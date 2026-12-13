import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const nativeVoicePath = fileURLToPath(new URL('../lib/native-voice.js', import.meta.url));
const nativeVoiceSource = readFileSync(nativeVoicePath, 'utf8');
// Only remove the ESM export keyword; execute the actual implementation in isolation.
const nativeVoiceScript = new vm.Script(
  nativeVoiceSource.replace(/^export\s+(?=class NativeVoice\b)/m, '') + '\nNativeVoice;',
  { filename: nativeVoicePath },
);

class FakeTimers {
  now = 0;
  nextId = 1;
  jobs = new Map();

  setTimeout = (callback, delay = 0, ...args) => {
    const id = this.nextId++;
    this.jobs.set(id, { at: this.now + Math.max(0, Number(delay) || 0), callback, args });
    return id;
  };

  clearTimeout = id => { this.jobs.delete(id); };

  tick(milliseconds) {
    const target = this.now + milliseconds;
    let executions = 0;
    while (true) {
      const next = [...this.jobs.entries()]
        .filter(([, job]) => job.at <= target)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      assert.ok(++executions < 1000, 'fake timers must not spin indefinitely');
      const [id, job] = next;
      this.jobs.delete(id);
      this.now = job.at;
      job.callback(...job.args);
    }
    this.now = target;
  }
}

// Standard, array-shaped SpeechRecognitionResult/List: length, numeric indices, item().
function withItem(array) {
  Object.defineProperty(array, 'item', { value: index => array[index] ?? null });
  return array;
}

function recognitionResult(isFinal, ...transcripts) {
  const result = withItem(transcripts.map((transcript, index) => ({
    transcript,
    confidence: 0.95 - index * 0.1,
  })));
  result.isFinal = isFinal;
  return result;
}

const final = (...transcripts) => recognitionResult(true, ...transcripts);
const interim = (...transcripts) => recognitionResult(false, ...transcripts);
const resultEvent = (resultIndex, ...results) => ({ resultIndex, results: withItem(results) });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks() {
  for (let index = 0; index < 8; index++) await Promise.resolve();
}

const callbackNames = [
  'onstart', 'onaudiostart', 'onspeechstart', 'onspeechend', 'onresult', 'onerror', 'onend',
];

function savedCallbacks(recognition) {
  return Object.fromEntries(callbackNames.map(name => [name, recognition[name]]));
}

function invokeLateCallbacks(callbacks) {
  for (const name of callbackNames) {
    const event = name === 'onresult'
      ? resultEvent(0, final('迟到的出牌'))
      : name === 'onerror' ? { error: 'not-allowed' } : {};
    callbacks[name]?.(event);
  }
}

function assertDetached(recognition) {
  for (const name of callbackNames) assert.equal(recognition[name], null, name);
}

function harness({ autoListenOnIdle = false, startError = null } = {}) {
  const timers = new FakeTimers();
  const recognitions = [];
  const statuses = [];
  const results = [];
  const utterances = [];
  const synthesisTasks = [];
  const players = [];
  const warnings = [];
  let idleCalls = 0;
  let activityCalls = 0;
  let voice;
  const onResult = (text, alternatives) => results.push({ text, alternatives: Array.from(alternatives) });

  class MockSpeechRecognition {
    constructor() {
      this.startCalls = 0;
      this.abortCalls = 0;
      for (const name of callbackNames) this[name] = null;
      recognitions.push(this);
    }

    start() {
      this.startCalls++;
      if (startError) throw startError;
    }

    abort() { this.abortCalls++; }
    emit(name, event = {}) { this[name]?.(event); }
  }

  class MockSpeechSynthesisUtterance {
    constructor(text) { this.text = text; }
  }

  const speechSynthesis = {
    synthesize(utterance) {
      utterances.push(utterance);
      const completion = deferred();
      const task = {
        finished: completion.promise,
        resolve: completion.resolve,
        reject: completion.reject,
        abortCalls: 0,
        abort() { this.abortCalls++; },
      };
      synthesisTasks.push(task);
      return Promise.resolve(task);
    },
  };

  class MockSpeechAudioPlayer {
    constructor(task) {
      this.task = task;
      this.playCalls = 0;
      this.stopCalls = 0;
      this.destroyCalls = 0;
      this.endedCallbacks = [];
      this.errorCallbacks = [];
      this.audioPlayer = {
        onEnded: callback => { this.endedCallbacks.push(callback); },
        onError: callback => { this.errorCallbacks.push(callback); },
      };
      players.push(this);
    }

    play() { this.playCalls++; }
    stop() { this.stopCalls++; }
    destroy() { this.destroyCalls++; }
    emitEnded() { for (const callback of this.endedCallbacks) callback(); }
    emitError() { for (const callback of this.errorCallbacks) callback(new Error('audio unavailable')); }
  }

  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [timers.now])); }
    static now() { return timers.now; }
  }

  const NativeVoice = nativeVoiceScript.runInNewContext({
    SpeechRecognition: MockSpeechRecognition,
    SpeechSynthesisUtterance: MockSpeechSynthesisUtterance,
    speechSynthesis,
    SpeechAudioPlayer: MockSpeechAudioPlayer,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    Date: FakeDate,
    console: { warn: (...args) => warnings.push(args) },
  });
  voice = new NativeVoice(
    (text, active, phase) => statuses.push({ text, active, phase }),
    () => {
      idleCalls++;
      if (autoListenOnIdle) voice.listen(onResult);
    },
    () => { activityCalls++; },
  );

  return {
    voice, timers, recognitions, statuses, results, utterances, synthesisTasks, players, warnings,
    get idleCalls() { return idleCalls; },
    get activityCalls() { return activityCalls; },
    get status() { return statuses.at(-1); },
    listen() {
      voice.listen(onResult);
      return recognitions.at(-1);
    },
  };
}

function assertDelivered(h, text, alternatives = []) {
  assert.deepEqual(h.results, [{ text, alternatives }]);
  assert.equal(h.voice.active, false);
  assert.equal(h.voice.recognition, null);
  assert.equal(h.timers.jobs.size, 0);
  assert.equal(h.status.phase, 'processing');
}

test('ASR mocks expose standard length, numeric alternatives and item() on both levels', () => {
  const event = resultEvent(0, final('出对七', '出对八'), interim('出'));
  assert.equal(event.results.length, 2);
  assert.equal(event.results.item(0), event.results[0]);
  assert.equal(event.results.item(2), null);
  assert.equal(event.results[0].length, 2);
  assert.equal(event.results[0].item(1).transcript, '出对八');
  assert.equal(event.results[0].item(2), null);
  assert.equal(event.results[0].isFinal, true);
  assert.equal(event.results[1].isFinal, false);
});

test('start matches device-safe single-recognition defaults; audiostart announces readiness', () => {
  const h = harness();
  const recognition = h.listen();
  assert.equal(recognition.lang, 'zh-CN');
  assert.equal(recognition.continuous, false);
  assert.equal(recognition.interimResults, false);
  assert.equal(recognition.maxAlternatives, 1);
  assert.equal(recognition.startCalls, 1);
  assert.equal(h.voice.active, true);
  assert.equal(h.status.phase, 'starting');
  assert.match(h.status.text, /准备收音/);
  recognition.emit('onstart');
  assert.equal(h.status.phase, 'starting');
  assert.equal(h.status.active, true);
  recognition.emit('onaudiostart');
  assert.equal(h.status.phase, 'listening');
  assert.match(h.status.text, /请说话/);
  h.listen();
  assert.equal(h.recognitions.length, 1, 'duplicate listen must not restart an active microphone');
});

test('speechstart also announces readiness when audiostart is absent', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onstart');
  recognition.emit('onspeechstart');
  assert.equal(h.status.phase, 'listening');
  assert.match(h.status.text, /请说话/);
});

test('final does not immediately abort; speechend starts an exact 450ms quiet settlement', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onaudiostart');
  recognition.emit('onspeechstart');
  recognition.emit('onresult', resultEvent(0, final('出对七')));
  assert.equal(recognition.abortCalls, 0);
  assert.deepEqual(h.results, []);
  assert.equal(h.voice.active, true);
  recognition.emit('onspeechend');
  h.timers.tick(449);
  assert.equal(recognition.abortCalls, 0);
  assert.deepEqual(h.results, []);
  h.timers.tick(1);
  assertDelivered(h, '出对七');
  assert.equal(recognition.abortCalls, 1);
  assert.equal(h.idleCalls, 0, 'command delivery, not onIdle, owns the next turn');
});

test('final-only service without speechstart/speechend still delivers after 450ms', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onstart');
  recognition.emit('onresult', resultEvent(0, final('三分')));
  h.timers.tick(449);
  assert.deepEqual(h.results, []);
  assert.equal(recognition.abortCalls, 0);
  h.timers.tick(1);
  assertDelivered(h, '三分');
});

test('speechstart without speechend waits for end instead of guessing a VAD timeout', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onspeechstart');
  recognition.emit('onresult', resultEvent(0, final('三带一'), final('八带九')));
  h.timers.tick(5000);
  assert.deepEqual(h.results, []);
  assert.equal(recognition.abortCalls, 0);
  assert.equal(h.voice.active, true);
  recognition.emit('onend');
  assertDelivered(h, '三带一，八带九');
});

test('multiple final fragments accumulate by resultIndex and reset the quiet window', () => {
  const h = harness();
  const recognition = h.listen();
  const first = final('三带一');
  recognition.emit('onresult', resultEvent(0, first));
  h.timers.tick(300);
  recognition.emit('onresult', resultEvent(1, first, final('八带九')));
  h.timers.tick(449);
  assert.deepEqual(h.results, []);
  assert.equal(recognition.abortCalls, 0);
  h.timers.tick(1);
  assertDelivered(h, '三带一，八带九');
});

test('repeated and corrected final at the same index replace rather than duplicate text', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(0, final('出对七')));
  h.timers.tick(100);
  recognition.emit('onresult', resultEvent(0, final('出对七')));
  h.timers.tick(100);
  recognition.emit('onresult', resultEvent(0, final('出对八')));
  h.timers.tick(450);
  assertDelivered(h, '出对八');
});

test('resultIndex limits updates and final delivery follows index order, not arrival order', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(1, final('必须忽略'), final('八带九')));
  recognition.emit('onresult', resultEvent(0, final('三带一'), final('八带九')));
  recognition.emit('onend');
  assertDelivered(h, '三带一，八带九');
});

test('interim cancels pending submission until the entire trailing fragment becomes final', () => {
  const h = harness();
  const recognition = h.listen();
  const first = final('三带一');
  recognition.emit('onresult', resultEvent(0, first));
  h.timers.tick(400);
  recognition.emit('onresult', resultEvent(1, first, interim('八带')));
  assert.equal(h.status.phase, 'listening');
  h.timers.tick(2000);
  assert.deepEqual(h.results, []);
  assert.equal(recognition.abortCalls, 0);
  recognition.emit('onresult', resultEvent(1, first, final('八带九')));
  h.timers.tick(449);
  assert.deepEqual(h.results, []);
  h.timers.tick(1);
  assertDelivered(h, '三带一，八带九');
});

test('an unchanged interim before resultIndex still blocks submission of later finals', () => {
  const h = harness();
  const recognition = h.listen();
  const prefix = interim('不要出');
  recognition.emit('onresult', resultEvent(0, prefix, final('对七')));
  recognition.emit('onresult', resultEvent(1, prefix, final('对八')));
  h.timers.tick(1000);
  assert.deepEqual(h.results, [], 'scan the whole result list, not just the changed suffix, for interim');
  assert.equal(recognition.abortCalls, 0);
  assert.equal(h.status.phase, 'listening');
  recognition.emit('onend');
  assert.deepEqual(h.results, []);
  assert.equal(h.idleCalls, 1);
  assert.equal(h.status.phase, 'idle');
});

test('a new speechstart cancels a final settlement until speech ends again', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(0, final('出')));
  h.timers.tick(400);
  recognition.emit('onspeechstart');
  h.timers.tick(1000);
  assert.deepEqual(h.results, []);
  recognition.emit('onresult', resultEvent(1, final('出'), final('对七')));
  recognition.emit('onspeechend');
  h.timers.tick(450);
  assertDelivered(h, '出，对七');
});

test('end delivers complete final immediately and cannot deliver again from a stale timer/callback', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(0, final('不叫')));
  const callbacks = savedCallbacks(recognition);
  recognition.emit('onend');
  assertDelivered(h, '不叫');
  invokeLateCallbacks(callbacks);
  h.timers.tick(1000);
  assertDelivered(h, '不叫');
  assert.equal(recognition.abortCalls, 1);
  assertDetached(recognition);
});

test('end rejects a trailing interim, even with an otherwise valid final prefix', async t => {
  for (const fragments of [[interim('出对')], [final('出对七'), interim('不要出')]]) {
    await t.test(fragments.length === 1 ? 'interim only' : 'final plus trailing interim', () => {
      const h = harness();
      const recognition = h.listen();
      recognition.emit('onresult', resultEvent(0, ...fragments));
      recognition.emit('onend');
      h.timers.tick(1000);
      assert.deepEqual(h.results, []);
      assert.equal(h.voice.active, false);
      assert.equal(h.voice.blocked, false);
      assert.equal(h.status.phase, 'idle');
      assert.match(h.status.text, /未收完整|重说/);
      assert.equal(h.idleCalls, 1);
      assert.equal(h.timers.jobs.size, 0);
    });
  }
});

test('partial plus no-speech never submits the interim or a truncated final prefix', async t => {
  for (const fragments of [[interim('三带')], [final('三带一'), interim('八带')]]) {
    await t.test(fragments.length === 1 ? 'interim only' : 'final plus trailing interim', () => {
      const h = harness();
      const recognition = h.listen();
      recognition.emit('onresult', resultEvent(0, ...fragments));
      recognition.emit('onerror', { error: 'no-speech' });
      recognition.emit('onend');
      h.timers.tick(1000);
      assert.deepEqual(h.results, []);
      assert.equal(h.voice.blocked, false);
      assert.equal(h.voice.active, false);
      assert.equal(h.status.phase, 'idle');
      assert.equal(h.idleCalls, 1);
      assert.equal(recognition.abortCalls, 1);
      assert.equal(h.timers.jobs.size, 0);
    });
  }
});

test('empty end and no-speech return idle without blocking a subsequent listen', async t => {
  for (const eventName of ['onend', 'onerror']) {
    await t.test(eventName, () => {
      const h = harness();
      const recognition = h.listen();
      recognition.emit(eventName, { error: 'no-speech' });
      assert.deepEqual(h.results, []);
      assert.equal(h.voice.blocked, false);
      assert.equal(h.voice.active, false);
      assert.equal(h.status.phase, 'idle');
      assert.match(h.status.text, /没有听清|重说/);
      assert.equal(h.idleCalls, 1);
      assertDetached(recognition);
      const retry = h.listen();
      assert.notEqual(retry, recognition);
      assert.equal(retry.startCalls, 1);
      assert.equal(h.voice.active, true);
    });
  }
});

test('no-speech after complete finals may deliver the complete utterance, not duplicate it', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(0, final('三带一'), final('八带九')));
  const callbacks = savedCallbacks(recognition);
  recognition.emit('onerror', { error: 'no-speech' });
  assertDelivered(h, '三带一，八带九');
  assert.equal(h.voice.blocked, false);
  invokeLateCallbacks(callbacks);
  h.timers.tick(1000);
  assertDelivered(h, '三带一，八带九');
});

test('permission errors block automatic retries and do not submit a final prefix', async t => {
  for (const error of ['not-allowed', 'service-not-allowed']) {
    await t.test(error, () => {
      const h = harness();
      const recognition = h.listen();
      recognition.emit('onresult', resultEvent(0, final('出对七')));
      const callbacks = savedCallbacks(recognition);
      recognition.emit('onerror', { error });
      assert.deepEqual(h.results, []);
      assert.equal(h.voice.blocked, true);
      assert.equal(h.voice.active, false);
      assert.equal(h.status.phase, 'error');
      assert.match(h.status.text, /麦克风权限.*重试/);
      assert.equal(h.idleCalls, 1);
      const statusCount = h.statuses.length;
      invokeLateCallbacks(callbacks);
      h.timers.tick(1000);
      assert.equal(h.statuses.length, statusCount);
      assert.equal(h.idleCalls, 1);
      assert.deepEqual(h.results, []);
      assertDetached(recognition);
    });
  }
});

test('network/audio-capture errors and synchronous startup failure leave a blocked error state', async t => {
  for (const error of ['network', 'audio-capture']) {
    await t.test(error, () => {
      const h = harness();
      const recognition = h.listen();
      recognition.emit('onerror', { error });
      assert.equal(h.voice.blocked, true);
      assert.equal(h.voice.active, false);
      assert.equal(h.status.phase, 'error');
      assert.match(h.status.text, /重试|按键/);
      assert.equal(h.idleCalls, 1);
      assert.deepEqual(h.results, []);
    });
  }
  await t.test('start throws', () => {
    const h = harness({ startError: new Error('microphone unavailable') });
    const recognition = h.listen();
    assert.equal(h.voice.blocked, true);
    assert.equal(h.voice.active, false);
    assert.equal(h.voice.recognition, null);
    assert.equal(h.status.phase, 'error');
    assert.deepEqual(h.results, []);
    assertDetached(recognition);
  });
});

test('stop clears pending final and rejects every late callback, including after a new listen', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(0, final('出对七')));
  const callbacks = savedCallbacks(recognition);
  h.voice.stop();
  assert.equal(recognition.abortCalls, 1);
  assertDetached(recognition);
  assert.equal(h.timers.jobs.size, 0);
  assert.equal(h.voice.active, false);
  const statusCount = h.statuses.length;
  invokeLateCallbacks(callbacks);
  h.timers.tick(1000);
  assert.equal(h.statuses.length, statusCount);
  assert.deepEqual(h.results, []);
  assert.equal(h.idleCalls, 0);
  const next = h.listen();
  invokeLateCallbacks(callbacks);
  assert.equal(h.voice.recognition, next);
  assert.equal(h.voice.active, true);
  assert.equal(next.abortCalls, 0);
  next.emit('onresult', resultEvent(0, final('不要')));
  h.timers.tick(450);
  assertDelivered(h, '不要');
});

test('single-segment alternatives preserve three standard candidates without including the primary twice', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(0, final(' 出对七 ', ' 出对八 ', ' 选择对七 ', '出对九')));
  recognition.emit('onend');
  assertDelivered(h, '出对七', ['出对八', '选择对七']);
});

test('single-segment alternatives trim and deduplicate the first three entries', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(0, final(' 出对七 ', '出对七', ' 出对八 ')));
  h.timers.tick(450);
  assertDelivered(h, '出对七', ['出对八']);
});

test('multi-segment candidates preserve cross-combinations that can conflict in action or rank', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(0, final('出', '选择'), final('对七', '对八')));
  recognition.emit('onend');
  assert.equal(h.results.length, 1);
  const { text, alternatives } = h.results[0];
  assert.equal(text, '出，对七');
  assert.deepEqual(
    new Set([text, ...alternatives]),
    new Set(['出，对七', '出，对八', '选择，对七', '选择，对八']),
    'multi-final alternatives must expose all four small-product candidates, not just primary/diagonal ones',
  );
  assert.equal(alternatives.length, 3, 'do not duplicate the primary or other combined candidates');
});

test('an alternative in either the first or last final segment survives aggregation', async t => {
  const cases = [
    { name: 'first segment', fragments: [final('出', '选择'), final('对七')], alternative: '选择，对七' },
    { name: 'last segment', fragments: [final('出'), final('对七', '对八')], alternative: '出，对八' },
  ];
  for (const { name, fragments, alternative } of cases) {
    await t.test(name, () => {
      const h = harness();
      const recognition = h.listen();
      recognition.emit('onresult', resultEvent(0, ...fragments));
      h.timers.tick(450);
      assert.equal(h.results.length, 1);
      assert.equal(h.results[0].text, '出，对七');
      assert.ok(h.results[0].alternatives.includes(alternative), `missing conflicting candidate: ${alternative}`);
    });
  }
});

test('oversized candidate products refuse the utterance instead of silently dropping conflicting alternatives', () => {
  const h = harness();
  const recognition = h.listen();
  const segments = Array.from({ length: 8 }, (_, index) => [`主${index}`, `备${index}`, `另${index}`]);
  recognition.emit('onresult', resultEvent(0, ...segments.map(candidates => final(...candidates))));
  const callbacks = savedCallbacks(recognition);
  recognition.emit('onend');
  assert.deepEqual(h.results, []);
  assert.equal(h.voice.active, false);
  assert.equal(h.voice.blocked, false);
  assert.equal(h.status.phase, 'idle');
  assert.match(h.status.text, /过多|重说/);
  assert.equal(h.idleCalls, 1);
  assert.equal(h.timers.jobs.size, 0);
  assertDetached(recognition);
  invokeLateCallbacks(callbacks);
  h.timers.tick(1000);
  assert.deepEqual(h.results, []);
  assert.equal(h.idleCalls, 1);
});

test('TTS waits for synthesis before play and actual audio onEnded before idle reopens the microphone', async () => {
  const h = harness({ autoListenOnIdle: true });
  const saying = h.voice.say('轮到你了');
  await flushMicrotasks();
  const task = h.synthesisTasks[0];
  const player = h.players[0];
  assert.equal(h.utterances[0].text, '轮到你了');
  assert.equal(h.voice.speaking, true);
  assert.equal(h.status.phase, 'speaking');
  assert.equal(player.task, task);
  assert.equal(player.playCalls, 0, 'do not play an empty source before synthesis completes');
  assert.equal(h.idleCalls, 0);
  assert.equal(h.recognitions.length, 0);
  task.resolve();
  await saying;
  assert.equal(player.playCalls, 1);
  assert.equal(player.endedCallbacks.length, 1);
  assert.equal(h.voice.speaking, true, 'task.finished means generated, not audibly finished');
  h.timers.tick(60000);
  assert.equal(h.idleCalls, 0, 'elapsed time is not evidence of playback completion');
  assert.equal(h.recognitions.length, 0);
  player.emitEnded();
  await flushMicrotasks();
  assert.equal(h.idleCalls, 1);
  assert.equal(h.voice.speaking, false);
  assert.equal(player.stopCalls, 1);
  assert.equal(player.destroyCalls, 1);
  assert.equal(task.abortCalls, 1);
  assert.equal(h.recognitions.length, 1);
  assert.equal(h.recognitions[0].startCalls, 1);
  assert.equal(h.voice.active, true);
  assert.equal(h.status.phase, 'starting');
  player.emitEnded();
  player.emitError();
  await flushMicrotasks();
  assert.equal(h.idleCalls, 1, 'late playback callbacks must not restart the new microphone');
  assert.equal(h.recognitions[0].abortCalls, 0);
});

test('TTS synthesis and playback errors release resources and notify idle exactly once', async t => {
  for (const kind of ['synthesis', 'playback']) {
    await t.test(kind, async () => {
      const h = harness();
      const saying = h.voice.say('请看牌桌');
      await flushMicrotasks();
      const task = h.synthesisTasks[0];
      const player = h.players[0];
      if (kind === 'synthesis') task.reject(new Error('synthesis unavailable'));
      else task.resolve();
      await saying;
      if (kind === 'playback') player.emitError();
      await flushMicrotasks();
      assert.equal(h.voice.speaking, false);
      assert.equal(h.voice.player, null);
      assert.equal(h.voice.task, null);
      assert.equal(h.status.phase, 'error');
      assert.match(h.status.text, /语音.*中断|语音播报不可用/);
      assert.equal(h.idleCalls, 1);
      assert.equal(player.stopCalls, 1);
      assert.equal(player.destroyCalls, 1);
      assert.equal(task.abortCalls, 1);
      player.emitEnded();
      player.emitError();
      await flushMicrotasks();
      assert.equal(h.idleCalls, 1);
    });
  }
});

test('close clears recognition callbacks/timer and ignores later service events', () => {
  const h = harness();
  const recognition = h.listen();
  recognition.emit('onresult', resultEvent(0, final('出对七')));
  const callbacks = savedCallbacks(recognition);
  h.voice.close();
  assert.equal(h.voice.active, false);
  assert.equal(h.voice.speaking, false);
  assert.equal(h.voice.recognition, null);
  assert.equal(h.voice.player, null);
  assert.equal(h.voice.task, null);
  assert.equal(h.timers.jobs.size, 0);
  assert.equal(recognition.abortCalls, 1);
  assertDetached(recognition);
  const statusCount = h.statuses.length;
  invokeLateCallbacks(callbacks);
  h.timers.tick(1000);
  assert.deepEqual(h.results, []);
  assert.equal(h.idleCalls, 0);
  assert.equal(h.statuses.length, statusCount);
});

test('close during pending synthesis or playback prevents play/idle from late completion', async t => {
  for (const stage of ['before task attachment', 'pending synthesis', 'playing']) {
    await t.test(stage, async () => {
      const h = harness({ autoListenOnIdle: true });
      const saying = h.voice.say('轮到你了');
      const task = h.synthesisTasks[0];
      if (stage !== 'before task attachment') await flushMicrotasks();
      if (stage === 'playing') {
        task.resolve();
        await saying;
      }
      const player = h.players[0];
      h.voice.close();
      const statusCount = h.statuses.length;
      task.resolve();
      await saying;
      player?.emitEnded();
      player?.emitError();
      await flushMicrotasks();
      h.timers.tick(60000);
      assert.equal(h.voice.active, false);
      assert.equal(h.voice.speaking, false);
      assert.equal(h.voice.player, null);
      assert.equal(h.voice.task, null);
      assert.equal(task.abortCalls, 1);
      assert.equal(h.idleCalls, 0);
      assert.equal(h.recognitions.length, 0);
      assert.equal(h.statuses.length, statusCount);
      assert.equal(h.timers.jobs.size, 0);
      if (player) {
        assert.equal(player.playCalls, stage === 'playing' ? 1 : 0);
        assert.equal(player.stopCalls, 1);
        assert.equal(player.destroyCalls, 1);
      } else assert.equal(h.players.length, 0);
    });
  }
});

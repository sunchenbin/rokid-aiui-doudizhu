const RESULT_SETTLE_MS = 450;

export class NativeVoice {
  constructor(onStatus, onIdle = () => {}, onActivity = () => {}) {
    this.onStatus = onStatus;
    this.onIdle = onIdle;
    this.onActivity = onActivity;
    this.recognition = null;
    this.player = null;
    this.task = null;
    this.resultTimer = null;
    this.generation = 0;
    this.active = false;
    this.speaking = false;
    this.blocked = false;
    this.enabled = true;
    this.phase = 'idle';
  }

  status(text, phase, transcript) {
    this.phase = phase;
    this.onStatus(text, this.active, phase, transcript);
  }

  silence() {
    this.generation++;
    this.speaking = false;
    if (this.player) { this.player.stop(); this.player.destroy(); this.player = null; }
    if (this.task) { this.task.abort(); this.task = null; }
    if (!this.active) this.status('', 'idle');
    this.onActivity();
  }

  async say(text) {
    if (!this.enabled || this.active) return;
    this.silence();
    this.speaking = true;
    this.status('正在播报，请稍候再说。', 'speaking');
    this.onActivity();
    const generation = this.generation;
    const finish = message => {
      if (generation !== this.generation) return;
      this.silence();
      if (message) this.status(message, 'error');
      this.onIdle();
    };
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = 'female-tianmei';
      const task = await speechSynthesis.synthesize(utterance);
      task.finished.catch(() => finish('语音合成中断，请查看牌桌文字。'));
      if (generation !== this.generation) { task.abort(); return; }
      this.task = task;
      this.player = new SpeechAudioPlayer(task);
      // Attach before chunks arrive, but do not play an empty audio source.
      await task.finished;
      if (generation !== this.generation) return;
      // Generation completion does not mean the audio has finished playing.
      this.player.audioPlayer.onEnded(() => Promise.resolve().then(() => finish()));
      this.player.audioPlayer.onError(() => Promise.resolve().then(() => finish('语音播报不可用，请查看牌桌文字。')));
      this.player.play();
    } catch (error) {
      console.warn('AIUI speech playback:', error.message);
      finish('语音播报不可用，请查看牌桌文字。');
    }
  }

  clearResultTimer() {
    if (this.resultTimer != null) clearTimeout(this.resultTimer);
    this.resultTimer = null;
  }

  listen(onResult) {
    if (this.active) return;
    this.silence();
    this.blocked = false;
    try {
      const recognition = new SpeechRecognition();
      this.recognition = recognition;
      recognition.lang = 'zh-CN';
      // 设备 ASR 与旧版本行为一致：单次识别、不请求中间结果、单候选。
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      this.active = true;
      this.onActivity();
      this.status('准备收音，请等“请说话”。', 'starting', '');
      const segments = new Map();
      let speaking = false;
      let hasInterim = false;
      const finish = () => {
        if (this.recognition !== recognition) return;
        const results = Array.from(segments).sort((a, b) => a[0] - b[0]).map(entry => entry[1]);
        const text = results.map(result => result[0]).join('，');
        let candidates = [''];
        for (const result of results) {
          candidates = candidates.flatMap(prefix => result.map(value => prefix ? `${prefix}，${value}` : value));
          if (candidates.length > 27) {
            this.stop();
            this.status('指令分段过多，请重说一条完整指令。', 'idle');
            this.onIdle();
            return;
          }
        }
        const alternatives = [...new Set(candidates)].filter(value => value !== text);
        this.stop();
        if (!text) {
          this.status('没有听清，请等提示后重说。', 'idle');
          this.onIdle();
          return;
        }
        this.status(`听到：${text}`, 'processing', text);
        onResult(text, alternatives);
      };
      const settle = () => {
        this.clearResultTimer();
        if (segments.size && !speaking && !hasInterim) this.resultTimer = setTimeout(finish, RESULT_SETTLE_MS);
      };
      const ready = () => {
        if (this.recognition !== recognition) return;
        this.status('请说话 · 三分 / 不叫 / 出对七 / 不要', 'listening');
      };
      recognition.onstart = () => {
        if (this.recognition === recognition) this.status('麦克风启动中，请稍候。', 'starting');
      };
      recognition.onaudiostart = ready;
      recognition.onspeechstart = () => {
        if (this.recognition !== recognition) return;
        speaking = true;
        this.clearResultTimer();
        ready();
      };
      recognition.onspeechend = () => {
        if (this.recognition !== recognition) return;
        speaking = false;
        this.status('正在识别，请稍候。', 'processing');
        settle();
      };
      recognition.onresult = event => {
        if (this.recognition !== recognition) return;
        hasInterim = Array.from(event.results).some(result => !result.isFinal);
        for (let index = event.resultIndex; index < event.results.length; index++) {
          const result = event.results[index];
          if (!result.isFinal) continue;
          const alternatives = [];
          for (let candidate = 0; candidate < Math.min(result.length, 3); candidate++) {
            const text = result[candidate].transcript.trim();
            if (text && !alternatives.includes(text)) alternatives.push(text);
          }
          if (alternatives.length) segments.set(index, alternatives);
        }
        const transcript = Array.from(segments).sort((a, b) => a[0] - b[0]).map(([, alternatives]) => alternatives[0]).join('，');
        this.status(hasInterim ? '正在听，请把指令说完整。' : '正在识别，请稍候。', hasInterim ? 'listening' : 'processing', transcript);
        settle();
      };
      recognition.onerror = event => {
        if (this.recognition !== recognition) return;
        if (event.error === 'no-speech' && segments.size && !hasInterim) { finish(); return; }
        const code = event.error || 'unknown';
        console.warn('AIUI speech recognition:', code, event.message || '');
        this.blocked = code !== 'no-speech' && code !== 'aborted';
        this.stop();
        const messages = {
          'no-speech': '没有听清，请等提示后重说。',
          aborted: '收音已停止，请轻触镜腿重试。',
          'not-allowed': '请允许麦克风权限，轻触镜腿重试。',
          'service-not-allowed': '请允许麦克风权限，轻触镜腿重试。',
          'audio-capture': '麦克风不可用，请检查设备后轻触镜腿重试。',
          network: '语音服务网络异常，请检查网络后轻触镜腿重试。'
        };
        this.status(messages[code] || '语音暂不可用，轻触镜腿重试或按键操作。', this.blocked ? 'error' : 'idle');
        this.onIdle();
      };
      recognition.onend = () => {
        if (this.recognition !== recognition) return;
        if (hasInterim) {
          this.stop();
          this.status('指令未收完整，请等提示后重说整句。', 'idle');
          this.onIdle();
          return;
        }
        finish();
      };
      recognition.start();
    } catch (error) {
      console.warn('AIUI speech recognition startup:', error.message || error);
      this.blocked = true;
      this.stop();
      this.status('无法启动收音，请轻触镜腿或点击开启语音重试。', 'error');
    }
  }

  stop() {
    this.clearResultTimer();
    const recognition = this.recognition;
    this.recognition = null;
    this.active = false;
    if (recognition) {
      for (const name of ['onstart', 'onaudiostart', 'onspeechstart', 'onspeechend', 'onresult', 'onerror', 'onend']) recognition[name] = null;
      recognition.abort();
    }
    this.onActivity();
    this.status('', 'idle');
  }

  close() { this.stop(); this.silence(); }
}

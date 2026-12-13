export class BackgroundMusic {
  constructor(AudioPlayerClass, onError) {
    this.AudioPlayerClass = AudioPlayerClass;
    this.onError = onError;
    this.player = null;
    this.wanted = false;
    this.failed = false;
    this.closed = false;
    this.targetVolume = 0;
    this.fadeTimer = null;
  }

  clearTimers() {
    if (this.fadeTimer != null) clearInterval(this.fadeTimer);
    this.fadeTimer = null;
  }

  setPlaying(playing, volume = 0.15) {
    if (this.closed || this.failed) return;
    if (this.wanted === playing && (!playing || this.targetVolume === volume)) return;
    const starting = playing && !this.wanted;
    this.wanted = playing;
    this.targetVolume = volume;
    this.clearTimers();
    try {
      if (!playing) {
        if (this.player) { this.player.volume = 0; this.player.pause(); }
        return;
      }
      if (!this.player) {
        this.player = new this.AudioPlayerClass();
        this.player.onError(() => this.fail(new Error('音频加载或播放失败')));
        this.player.src = '/assets/audio/huanle-doudizhu.mp3';
        this.player.loop = true;
      }
      if (starting) {
        this.player.volume = Math.min(volume, 0.03);
        this.player.play();
        if (!this.wanted || !this.player) return;
      }
      // Lower the music before speech or recording starts, without interrupting the track.
      if (this.player.volume >= volume) { this.player.volume = volume; return; }
      const initialVolume = this.player.volume;
      let step = 0;
      this.fadeTimer = setInterval(() => {
        try {
          step++;
          this.player.volume = step === 10 ? volume : initialVolume + (volume - initialVolume) * step / 10;
          if (step === 10) { clearInterval(this.fadeTimer); this.fadeTimer = null; }
        } catch (error) { this.fail(error); }
      }, 50);
    } catch (error) { this.fail(error); }
  }

  fail(error) {
    if (this.closed || this.failed) return;
    this.failed = true;
    this.wanted = false;
    this.clearTimers();
    const player = this.player;
    this.player = null;
    try { if (player) player.destroy(); } finally { this.onError(error.message); }
  }

  destroy() {
    this.closed = true;
    this.wanted = false;
    this.clearTimers();
    const player = this.player;
    this.player = null;
    if (player) player.destroy();
  }
}

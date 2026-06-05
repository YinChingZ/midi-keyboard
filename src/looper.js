/* ==========================================================================
   实时乐句循环器核心引擎 - looper.js
   ========================================================================== */

export class PhraseLooper {
  constructor(synthEngine) {
    this.synth = synthEngine;
    
    // Looper 状态: 'IDLE' | 'RECORDING' | 'PLAYING' | 'OVERDUB'
    this.state = 'IDLE';
    
    // 乐曲时间设置
    this.bpm = 120;
    this.beatsPerBar = 4;
    this.barCount = 2; // 默认循环长度：2 小节
    this.gridSync = true; // 是否对齐小节与网格
    this.quantize = false; // 是否量化到 16 分音符
    
    // 循环播放控制
    this.loopDuration = 0; // 循环总时长 (秒)
    this.loopStartTime = 0; // 循环在 AudioContext 中的绝对开始时间
    this.loopVolume = 0.8;
    this.isMetronomeOn = false;
    this.metronomeVolume = 0.3;
    
    // 存储录制的事件
    // Note event: { type: 'note', note: number, velocity: number, time: number, duration: number, preset: string }
    // Drum event: { type: 'drum', padIndex: number, velocity: number, time: number }
    this.events = [];
    
    // 正在录制但未松开的琴键 (用于记录音符持续时间)
    // Key: midiNote, Value: { note: number, velocity: number, startTime: number, preset: string }
    this.activeNotes = {};
    
    // 撤销历史堆栈 (用于 Layer Undo)
    this.history = [];
    
    // 调度器变量 (A Tale of Two Clocks)
    this.schedulerId = null;
    this.nextScheduleTime = 0;
    this.lookahead = 0.100; // 100ms 调度窗口
    this.stepSize = 0.025; // 25ms 调度步长 (在 40Hz 循环中前进)
    
    // UI 进度回调
    this.onPlayheadUpdate = null;
    this.onStateChange = null;
    this.onMetronomeTick = null; // 节拍器击拍回调 (isDownbeat, beatIndex)
  }

  /**
   * 启动 Looper 内部的时钟调度器
   */
  startScheduler() {
    if (!this.synth.ctx) return;
    this.nextScheduleTime = this.synth.ctx.currentTime;
    if (this.schedulerId) return;
    
    this.schedulerId = setInterval(() => {
      if (this.synth.ctx && (this.state !== 'IDLE' || this.isMetronomeOn)) {
        this.scheduler();
      }
    }, this.stepSize * 1000);
  }

  /**
   * 停止调度器
   */
  stopScheduler() {
    if (this.schedulerId) {
      clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
  }

  /**
   * 核心调度器逻辑 (时间前推并 schedule 声音)
   */
  scheduler() {
    const now = this.synth.ctx.currentTime;
    const lookaheadEnd = now + this.lookahead;
    
    // 如果没有循环长度，且不需要节拍器运行，且不是在录音，则跳过
    const needsMetronomeOnly = (this.state === 'RECORDING' || this.state === 'IDLE') && this.isMetronomeOn;
    if (this.loopDuration <= 0 && !needsMetronomeOnly && this.state !== 'RECORDING') return;

    while (this.nextScheduleTime < lookaheadEnd) {
      const t1 = this.nextScheduleTime - this.loopStartTime;
      const t2 = t1 + this.stepSize;

      // 1. 如果是固定长度录音，且时间到达边界，执行自动 Loop 回放
      if (this.state === 'RECORDING' && this.loopDuration > 0 && t1 >= this.loopDuration) {
        setTimeout(() => {
          if (this.state === 'RECORDING') {
            // 强制收尾所有正在按下的琴键
            Object.keys(this.activeNotes).forEach(midiNote => {
              this.recordNoteOff(parseInt(midiNote));
            });
            this.saveHistory();
            this.state = 'PLAYING';
            this.loopStartTime = this.synth.ctx.currentTime;
            this.nextScheduleTime = this.loopStartTime;
            this.notifyStateChange();
          }
        }, 0);
        return;
      }

      if (this.loopDuration > 0) {
        // 2. 调度播放已录制事件 (仅限 PLAYING 或 OVERDUB 状态)
        if (this.state === 'PLAYING' || this.state === 'OVERDUB') {
          this.events.forEach(event => {
            if (this.isEventInInterval(event.time, t1, t2, this.loopDuration)) {
              const tAbs = this.calculateAbsoluteTime(event.time, t1, this.loopDuration);
              
              if (event.type === 'note') {
                const vel = event.velocity * this.loopVolume;
                this.synth.triggerScheduledNote(
                  event.note, 
                  vel, 
                  tAbs, 
                  tAbs + event.duration, 
                  event.preset
                );
              } else if (event.type === 'drum') {
                const vel = event.velocity * this.loopVolume;
                this.synth.playDrum(event.padIndex, vel, tAbs);
              }
            }
          });
        }
        
        // 3. 调度节拍器声与击拍回调
        const beatDuration = 60 / this.bpm;
        const beatsPerLoop = Math.round(this.loopDuration / beatDuration);
        
        for (let i = 0; i < beatsPerLoop; i++) {
          const beatTime = i * beatDuration;
          if (this.isEventInInterval(beatTime, t1, t2, this.loopDuration)) {
            const tAbs = this.calculateAbsoluteTime(beatTime, t1, this.loopDuration);
            const isDownbeat = (i % this.beatsPerBar === 0);
            
            if (this.isMetronomeOn) {
              this.playMetronomeClick(tAbs, isDownbeat);
            }
            
            const delay = (tAbs - this.synth.ctx.currentTime) * 1000;
            if (this.onMetronomeTick) {
              if (delay > 0) {
                setTimeout(() => this.onMetronomeTick(isDownbeat, i), delay);
              } else {
                this.onMetronomeTick(isDownbeat, i);
              }
            }
          }
        }
        
        // 4. 触发 UI 进度回调以同步光标位置
        if (this.onPlayheadUpdate) {
          const relativeTime = t1 % this.loopDuration;
          const playheadRatio = Math.max(0, Math.min(1, relativeTime / this.loopDuration));
          const currentBeat = (relativeTime / (60 / this.bpm)) + 1;
          this.onPlayheadUpdate(playheadRatio, currentBeat);
        }
      } 
      else if (this.state === 'RECORDING' || needsMetronomeOnly) {
        // 5. 自由长度录音或空闲节拍器模式
        const beatDuration = 60 / this.bpm;
        const startBeat = Math.ceil(t1 / beatDuration);
        
        for (let i = startBeat; i * beatDuration < t2; i++) {
          const beatTime = i * beatDuration;
          const tAbs = this.loopStartTime + beatTime;
          const isDownbeat = (i % this.beatsPerBar === 0);
          
          if (this.isMetronomeOn) {
            this.playMetronomeClick(tAbs, isDownbeat);
          }
          
          const delay = (tAbs - this.synth.ctx.currentTime) * 1000;
          if (this.onMetronomeTick) {
            if (delay > 0) {
              setTimeout(() => this.onMetronomeTick(isDownbeat, i), delay);
            } else {
              this.onMetronomeTick(isDownbeat, i);
            }
          }
        }
        
        // 触发 UI 进度回调 (对于自由录音，playheadRatio 为 1.0)
        if (this.onPlayheadUpdate && this.state === 'RECORDING') {
          const currentBeat = (t1 / (60 / this.bpm)) + 1;
          this.onPlayheadUpdate(1.0, currentBeat);
        }
      }

      // 时间向前推进一步
      this.nextScheduleTime += this.stepSize;
    }
  }

  /**
   * 判断一个相对时间点是否落在当前的调度区间内 (支持跨边界环形判断)
   */
  isEventInInterval(eTime, t1, t2, duration) {
    if (t2 - t1 >= duration) return true; // 区间比循环本身还长
    
    // 将 t1, t2 映射到 0 ~ duration 的区间内
    const t1Mod = ((t1 % duration) + duration) % duration;
    const t2Mod = ((t2 % duration) + duration) % duration;
    
    if (t1Mod <= t2Mod) {
      // 正常区间 (未跨越边界)
      return eTime >= t1Mod && eTime < t2Mod;
    } else {
      // 环形跨越边界区间 (例如从 3.9 秒跨到 0.1 秒)
      return eTime >= t1Mod || eTime < t2Mod;
    }
  }

  /**
   * 计算事件在 AudioContext 上的绝对时间
   */
  calculateAbsoluteTime(eTime, t1, duration) {
    const t1Mod = ((t1 % duration) + duration) % duration;
    let loopIndex = Math.floor(t1 / duration);
    
    // 如果事件在跨界后半段 (例如 eTime 小于 t1Mod)，说明属于下一个 loop 循环周期
    if (eTime < t1Mod) {
      loopIndex += 1;
    }
    
    return this.loopStartTime + loopIndex * duration + eTime;
  }

  /**
   * 播放精准的木质节拍器声音
   */
  /**
   * 播放精准的拟真木质节拍器声音 (合成器实现: 极短的音高下滑 + 高通白噪声瞬间冲击)
   */
  playMetronomeClick(time, isDownbeat) {
    const ctx = this.synth.ctx;
    if (!ctx) return;
    
    // 1. 产生主音高点击 (Oscillator)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    
    osc.connect(gain);
    
    // 连接到 masterGain 以同步主音量调节
    const masterVol = this.synth.masterGain ? this.synth.masterGain.gain.value : 0.7;
    const vol = this.metronomeVolume * masterVol;
    
    gain.connect(ctx.destination);
    
    // 强拍高音 (1200Hz)，弱拍低音 (800Hz)
    const freq = isDownbeat ? 1200 : 800;
    osc.frequency.setValueAtTime(freq, time);
    // 快速向下扫频，模拟木质敲击产生的急剧失谐感
    osc.frequency.exponentialRampToValueAtTime(freq / 2, time + 0.04);
    
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
    
    osc.start(time);
    osc.stop(time + 0.05);
    
    // 2. 产生打击乐高频冲击瞬态 (Noise transient burst)
    const bufferSize = ctx.sampleRate * 0.008; // 8毫秒的冲击声
    if (ctx.createBuffer && bufferSize > 0) {
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'highpass';
      noiseFilter.frequency.setValueAtTime(2000, time);
      
      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(vol * 0.5, time);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.008);
      
      noise.connect(noiseFilter).connect(noiseGain).connect(ctx.destination);
      noise.start(time);
      noise.stop(time + 0.01);
    }
  }

  // --- 录制接口 (Main.js 交互监听) ---

  /**
   * 键盘琴键按下记录
   */
  recordNoteOn(midiNote, velocity) {
    if (this.state !== 'RECORDING' && this.state !== 'OVERDUB') return;
    
    const now = this.synth.ctx.currentTime;
    
    // 记录绝对时间与相对时间
    let time = 0;
    if (this.state === 'OVERDUB') {
      time = (now - this.loopStartTime) % this.loopDuration;
    } else {
      time = now - this.loopStartTime;
    }
    
    // 16分音符量化对齐
    if (this.quantize && this.loopDuration > 0) {
      time = this.quantizeTime(time);
    }
    
    this.activeNotes[midiNote] = {
      note: midiNote,
      velocity: velocity,
      startTime: time,
      absStartTime: now,
      preset: this.synth.preset
    };
  }

  /**
   * 键盘琴键松开记录
   */
  recordNoteOff(midiNote) {
    const active = this.activeNotes[midiNote];
    if (!active) return;
    
    const now = this.synth.ctx.currentTime;
    let duration = 0;
    
    if (this.state === 'RECORDING') {
      duration = now - active.absStartTime;
    } else {
      // OVERDUB 模式
      duration = now - active.absStartTime;
      // 限制在 loop 总时长之内
      if (duration > this.loopDuration) {
        duration = this.loopDuration;
      }
    }
    
    // 如果持续时间太短，做一个微小容错
    duration = Math.max(0.05, duration);
    
    // 保存音符事件
    this.addEvent({
      type: 'note',
      note: active.note,
      velocity: active.velocity,
      time: active.startTime,
      duration: duration,
      preset: active.preset
    });
    
    delete this.activeNotes[midiNote];
  }

  /**
   * 鼓垫击打记录
   */
  recordDrumHit(padIndex, velocity) {
    if (this.state !== 'RECORDING' && this.state !== 'OVERDUB') return;
    
    const now = this.synth.ctx.currentTime;
    let time = 0;
    
    if (this.state === 'OVERDUB') {
      time = (now - this.loopStartTime) % this.loopDuration;
    } else {
      time = now - this.loopStartTime;
    }
    
    // 16分音符量化对齐
    if (this.quantize && this.loopDuration > 0) {
      time = this.quantizeTime(time);
    }
    
    this.addEvent({
      type: 'drum',
      padIndex: padIndex,
      velocity: velocity,
      time: time
    });
  }

  /**
   * 添加事件并保存历史
   */
  addEvent(event) {
    // 仅在 overdub 状态开始时或者单次记录操作保存历史
    this.events.push(event);
  }

  /**
   * 将相对时间量化到 16 分音符网格
   */
  quantizeTime(time) {
    const beatDuration = 60 / this.bpm;
    const grid16 = beatDuration / 4; // 16分音符的秒数
    
    let quantized = Math.round(time / grid16) * grid16;
    
    // 越界保护 (若量化后等于或超过循环长度，折返到0)
    if (this.loopDuration > 0 && quantized >= this.loopDuration) {
      quantized = 0;
    }
    
    return quantized;
  }

  // --- Looper 操作控制 ---

  /**
   * 按下主 Looper Pedal (REC / PLAY 合一踩踏板)
   */
  pressPedal() {
    const now = this.synth.ctx.currentTime;
    
    if (this.state === 'IDLE') {
      // 1. 开始录音
      this.state = 'RECORDING';
      this.events = [];
      this.activeNotes = {};
      this.history = [];
      this.loopStartTime = now;
      
      // 若是固定长度模式，则立即初始化 loopDuration，以便于在录制时能实时看到扫掠进度和音符
      const beatDuration = 60 / this.bpm;
      const barDuration = beatDuration * this.beatsPerBar;
      if (this.gridSync && this.barCount !== 'Auto') {
        this.loopDuration = this.barCount * barDuration;
      } else {
        this.loopDuration = 0;
      }
      
      this.startScheduler();
      this.notifyStateChange();
    } 
    else if (this.state === 'RECORDING') {
      // 2. 完成第一层录音，确立循环长度，开始循环播放
      const takeDuration = now - this.loopStartTime;
      
      // 强制收尾当前正按下的琴键
      Object.keys(this.activeNotes).forEach(midiNote => {
        this.recordNoteOff(parseInt(midiNote));
      });
      
      if (this.events.length === 0) {
        // 如果空录，直接退回 IDLE
        this.reset();
        return;
      }
      
      // 确立循环长度
      const beatDuration = 60 / this.bpm;
      const barDuration = beatDuration * this.beatsPerBar;
      
      if (this.gridSync) {
        // 同步对齐模式：向上取整到最接近的小节数 (以防录音刚好漏了一拍)
        // 或者如果 barCount 设定了固定值，直接使用固定长度
        if (this.barCount === 'Auto') {
          const calculatedBars = Math.max(1, Math.round(takeDuration / barDuration));
          this.loopDuration = calculatedBars * barDuration;
        } else {
          this.loopDuration = this.barCount * barDuration;
        }
      } else {
        // 自由模式：完全以第一层录制长度为准
        this.loopDuration = Math.max(0.2, takeDuration);
      }
      
      // 保存首层历史记录
      this.saveHistory();
      
      this.state = 'PLAYING';
      this.loopStartTime = now; // 顺延启动时间
      this.nextScheduleTime = now;
      
      this.notifyStateChange();
    } 
    else if (this.state === 'PLAYING' || this.state === 'OVERDUB') {
      // 3. 停止播放
      this.stop();
    }
  }

  /**
   * 切换 Overdub (叠录) 状态
   */
  toggleOverdub() {
    if (this.state === 'PLAYING') {
      // 开启叠录前保存历史
      this.saveHistory();
      this.state = 'OVERDUB';
      this.notifyStateChange();
    } else if (this.state === 'OVERDUB') {
      // 关闭叠录，回到普通播放
      this.state = 'PLAYING';
      this.notifyStateChange();
    }
  }

  /**
   * 停止播放
   */
  stop() {
    if (this.state === 'IDLE') return;
    
    // 强制收尾所有正在记录的琴键
    Object.keys(this.activeNotes).forEach(midiNote => {
      this.recordNoteOff(parseInt(midiNote));
    });
    
    this.state = 'IDLE';
    if (!this.isMetronomeOn) {
      this.stopScheduler();
    }
    this.notifyStateChange();
    
    // 触发 UI 回调
    if (this.onPlayheadUpdate) {
      this.onPlayheadUpdate(0, 1);
    }
  }

  /**
   * 恢复播放 (从头开始)
   */
  play() {
    if (this.loopDuration <= 0) return;
    
    const now = this.synth.ctx.currentTime;
    this.state = 'PLAYING';
    this.loopStartTime = now;
    this.nextScheduleTime = now;
    this.startScheduler();
    
    this.notifyStateChange();
  }

  /**
   * 撤销最后一层叠录 (Undo)
   */
  undo() {
    if (this.history.length === 0) return false;
    
    // 还原到上一个历史事件列表
    this.events = this.history.pop();
    return true;
  }

  /**
   * 清除循环器全部内容
   */
  clear() {
    this.reset();
  }

  reset() {
    this.isMetronomeOn = false;
    this.stopScheduler();
    this.state = 'IDLE';
    this.events = [];
    this.activeNotes = {};
    this.history = [];
    this.loopDuration = 0;
    this.loopStartTime = 0;
    
    this.notifyStateChange();
    
    if (this.onPlayheadUpdate) {
      this.onPlayheadUpdate(0, 1);
    }
  }

  // --- 历史纪录维护 ---

  saveHistory() {
    // 深度克隆事件数组并推入历史栈
    const clone = this.events.map(e => ({ ...e }));
    this.history.push(clone);
    
    // 历史栈上限
    if (this.history.length > 10) {
      this.history.shift();
    }
  }

  // --- 参数调节器 ---

  setBPM(newBPM) {
    newBPM = Math.min(240, Math.max(40, newBPM));
    const oldBPM = this.bpm;
    this.bpm = newBPM;
    
    // 只有在已有录制好的内容时，才做拉伸 (Time Stretch) 算法
    if (this.loopDuration > 0) {
      const stretchFactor = oldBPM / newBPM;
      
      // 1. 拉伸循环总长度
      this.loopDuration *= stretchFactor;
      
      // 2. 拉伸每一个事件的时间与音符的 duration
      this.events.forEach(event => {
        event.time *= stretchFactor;
        if (event.type === 'note') {
          event.duration *= stretchFactor;
        }
      });
      
      // 3. 重调 loopStartTime 防止播放指针发生剧烈跳动
      const now = this.synth.ctx.currentTime;
      const elapsed = now - this.loopStartTime;
      this.loopStartTime = now - (elapsed * stretchFactor);
      
      // 4. 重调下一个调度时钟
      this.nextScheduleTime = now;
    }
  }

  setVolume(vol) {
    this.loopVolume = Math.min(1.0, Math.max(0, vol));
  }

  setMetronome(active) {
    this.isMetronomeOn = active;
    if (active) {
      if (this.state === 'IDLE' && this.synth.ctx) {
        this.loopStartTime = this.synth.ctx.currentTime;
        this.startScheduler();
      }
    } else {
      if (this.state === 'IDLE') {
        this.stopScheduler();
      }
    }
  }

  setMetronomeVolume(vol) {
    this.metronomeVolume = Math.min(1.0, Math.max(0, vol));
  }

  setQuantize(active) {
    this.quantize = active;
  }

  setBarCount(bars) {
    this.barCount = bars; // 'Auto' | 1 | 2 | 4 | 8
  }

  setGridSync(active) {
    this.gridSync = active;
  }

  notifyStateChange() {
    if (this.onStateChange) {
      this.onStateChange(this.state);
    }
  }
}

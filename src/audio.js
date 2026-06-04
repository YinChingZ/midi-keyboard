/* ==========================================================================
   Web Audio API 合成器引擎 - audio.js
   ========================================================================== */

/**
 * 单个按键的发声音轨 (Voice)
 */
class Voice {
  constructor(ctx, frequency, velocity, preset, destination, envSettings, filterSettings, startTime = null) {
    this.ctx = ctx;
    this.frequency = frequency;
    this.velocity = velocity; // 0 ~ 1
    this.preset = preset;
    this.destination = destination;
    this.env = { ...envSettings };
    this.filterSettings = { ...filterSettings };
    
    this.oscillators = [];
    this.gains = [];
    this.filterNode = null;
    this.voiceGain = null;
    
    this.isPlaying = false;
    this.startTime = startTime !== null ? startTime : this.ctx.currentTime;
    
    this.init();
  }

  init() {
    
    // 1. 创建该音轨的专属增益控制节点 (用于包络)
    this.voiceGain = this.ctx.createGain();
    this.voiceGain.gain.setValueAtTime(0, this.startTime);
    
    // 2. 创建专属低通滤波器 (用于截止频率包络扫频)
    this.filterNode = this.ctx.createBiquadFilter();
    this.filterNode.type = this.filterSettings.type;
    this.filterNode.Q.setValueAtTime(this.filterSettings.Q, this.startTime);
    
    // 3. 连接链路: Osc(s) -> Filter -> VoiceGain -> Destination (Master/Effects)
    this.filterNode.connect(this.voiceGain);
    this.voiceGain.connect(this.destination);
    
    // 4. 根据音色预设构建不同的振荡器组合
    const velMultiplier = this.velocity; // 力度感应
    
    switch (this.preset) {
      case 'piano':
        this.buildPianoVoice(velMultiplier);
        break;
      case 'saw':
        this.buildSawVoice(velMultiplier);
        break;
      case 'organ':
        this.buildOrganVoice(velMultiplier);
        break;
      case 'pad':
        this.buildPadVoice(velMultiplier);
        break;
      case 'chiptune':
        this.buildChiptuneVoice(velMultiplier);
        break;
      default:
        this.buildPianoVoice(velMultiplier);
    }
  }

  buildPianoVoice(vel) {
    // 钢琴由正弦波(基音)和三角波(谐音)混叠，并加入极短的高频噪音作为击弦声
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(this.frequency, this.startTime);
    
    const osc2 = this.ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(this.frequency * 2, this.startTime); // 二倍频
    
    const gain1 = this.ctx.createGain();
    const gain2 = this.ctx.createGain();
    
    gain1.gain.setValueAtTime(0.7 * vel, this.startTime);
    gain2.gain.setValueAtTime(0.25 * vel, this.startTime);
    
    osc1.connect(gain1).connect(this.filterNode);
    osc2.connect(gain2).connect(this.filterNode);
    
    osc1.start(this.startTime);
    osc2.start(this.startTime);
    
    this.oscillators.push(osc1, osc2);
    this.gains.push(gain1, gain2);
    
    // 钢琴打击乐敲击模拟：极短的噪音脉冲
    if (this.ctx.createBuffer) {
      const bufferSize = this.ctx.sampleRate * 0.015; // 15毫秒
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = buffer;
      const noiseFilter = this.ctx.createBiquadFilter();
      noiseFilter.type = 'highpass';
      noiseFilter.frequency.setValueAtTime(1000, this.startTime);
      
      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.2 * vel, this.startTime);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, this.startTime + 0.015);
      
      noise.connect(noiseFilter).connect(noiseGain).connect(this.filterNode);
      noise.start(this.startTime);
    }
  }

  buildSawVoice(vel) {
    // 两个稍微失谐(detune)的锯齿波，声音浑厚
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(this.frequency, this.startTime);
    osc1.detune.setValueAtTime(-8, this.startTime); // 负失谐
    
    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(this.frequency, this.startTime);
    osc2.detune.setValueAtTime(8, this.startTime); // 正失谐
    
    const gain1 = this.ctx.createGain();
    const gain2 = this.ctx.createGain();
    
    gain1.gain.setValueAtTime(0.4 * vel, this.startTime);
    gain2.gain.setValueAtTime(0.4 * vel, this.startTime);
    
    osc1.connect(gain1).connect(this.filterNode);
    osc2.connect(gain2).connect(this.filterNode);
    
    osc1.start(this.startTime);
    osc2.start(this.startTime);
    
    this.oscillators.push(osc1, osc2);
    this.gains.push(gain1, gain2);
  }

  buildOrganVoice(vel) {
    // 风琴模拟：多路拉杆谐波（正弦波叠加）
    const harmonics = [1, 2, 3, 4];
    const volumes = [0.6, 0.4, 0.3, 0.2];
    
    harmonics.forEach((h, index) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(this.frequency * h, this.startTime);
      
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(volumes[index] * vel, this.startTime);
      
      osc.connect(gain).connect(this.filterNode);
      osc.start(this.startTime);
      
      this.oscillators.push(osc);
      this.gains.push(gain);
    });
  }

  buildPadVoice(vel) {
    // 氛围铺底：双路慢速渐变的锯齿波与三角波
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(this.frequency, this.startTime);
    osc1.detune.setValueAtTime(-15, this.startTime);
    
    const osc2 = this.ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(this.frequency, this.startTime);
    osc2.detune.setValueAtTime(15, this.startTime);
    
    const gain1 = this.ctx.createGain();
    const gain2 = this.ctx.createGain();
    
    gain1.gain.setValueAtTime(0.45 * vel, this.startTime);
    gain2.gain.setValueAtTime(0.45 * vel, this.startTime);
    
    osc1.connect(gain1).connect(this.filterNode);
    osc2.connect(gain2).connect(this.filterNode);
    
    osc1.start(this.startTime);
    osc2.start(this.startTime);
    
    this.oscillators.push(osc1, osc2);
    this.gains.push(gain1, gain2);
  }

  buildChiptuneVoice(vel) {
    // 8-Bit 复古游戏音效：方波 + LFO 颤音
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(this.frequency, this.startTime);
    
    // 颤音低频振荡器 (Vibrato LFO)
    const lfo = this.ctx.createOscillator();
    lfo.frequency.setValueAtTime(6.5, this.startTime); // 6.5Hz 颤音
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.setValueAtTime(12, this.startTime); // 音高偏移幅度
    
    lfo.connect(lfoGain).connect(osc.frequency);
    lfo.start(this.startTime);
    
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.5 * vel, this.startTime);
    
    osc.connect(gain).connect(this.filterNode);
    osc.start(this.startTime);
    
    this.oscillators.push(osc, lfo);
    this.gains.push(gain, lfoGain);
  }

  /**
   * 触发声音 (ADSR 起音/衰减阶段调度)
   */
  start() {
    this.isPlaying = true;
    const now = this.startTime;
    
    const attack = parseFloat(this.env.attack);
    const decay = parseFloat(this.env.decay);
    const sustain = parseFloat(this.env.sustain);
    const cutoff = parseFloat(this.filterSettings.cutoff);
    
    // --- 振幅包络 (Amplitude Envelope) ---
    this.voiceGain.gain.cancelScheduledValues(now);
    // 起音阶段：从 0 到 1
    this.voiceGain.gain.setValueAtTime(0, now);
    this.voiceGain.gain.linearRampToValueAtTime(1.0, now + attack);
    // 衰减阶段：从 1.0 衰减到维持电平 (Sustain)
    this.voiceGain.gain.exponentialRampToValueAtTime(Math.max(0.001, sustain), now + attack + decay);

    // --- 滤波器包络扫频 (Filter Cutoff Sweep) ---
    this.filterNode.frequency.cancelScheduledValues(now);
    
    if (this.preset === 'saw' || this.preset === 'pad') {
      // 锯齿波和铺底音色需要做精彩的低通滤波扫频
      const startCutoff = this.preset === 'saw' ? cutoff * 2.5 : cutoff * 1.5;
      const sustainCutoff = cutoff;
      
      this.filterNode.frequency.setValueAtTime(Math.min(20000, startCutoff), now);
      this.filterNode.frequency.exponentialRampToValueAtTime(
        Math.max(50, sustainCutoff), 
        now + attack + decay
      );
    } else {
      // 其它音色保持设定值
      this.filterNode.frequency.setValueAtTime(Math.max(50, cutoff), now);
    }
  }

  /**
   * 释放琴键 (ADSR 释放阶段调度)
   */
  stop(isPedalActive = false, stopTime = null) {
    if (!this.isPlaying) return;
    
    // 如果有延音踏板踩着，当前不触发释放，等到踏板抬起时再释放
    if (isPedalActive) {
      return;
    }
    
    this.isPlaying = false;
    const now = stopTime !== null ? stopTime : this.ctx.currentTime;
    const release = parseFloat(this.env.release);
    
    // --- 振幅包络释放 ---
    this.voiceGain.gain.cancelScheduledValues(now);
    // 从当前大小平滑释放到 0
    const currentGain = now > this.ctx.currentTime ? parseFloat(this.env.sustain) : this.voiceGain.gain.value;
    this.voiceGain.gain.setValueAtTime(currentGain, now);
    this.voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + release);

    // --- 滤波器释放 ---
    this.filterNode.frequency.cancelScheduledValues(now);
    const currentCutoff = now > this.ctx.currentTime ? parseFloat(this.filterSettings.cutoff) : this.filterNode.frequency.value;
    this.filterNode.frequency.setValueAtTime(currentCutoff, now);
    this.filterNode.frequency.exponentialRampToValueAtTime(50, now + release);
    
    // 延迟销毁振荡器资源，防止内存泄漏和爆音
    const totalReleaseTime = release + 0.1;
    this.oscillators.forEach(osc => {
      try {
        osc.stop(now + totalReleaseTime);
      } catch (e) {
        // 防止已经停止的 oscillator 重复 stop 抛错
      }
    });
    
    const delayMs = Math.max(0, (now - this.ctx.currentTime) + totalReleaseTime) * 1000;
    setTimeout(() => {
      this.destroy();
    }, delayMs);
  }

  destroy() {
    this.oscillators.forEach(osc => osc.disconnect());
    this.gains.forEach(g => g.disconnect());
    if (this.filterNode) this.filterNode.disconnect();
    if (this.voiceGain) this.voiceGain.disconnect();
    this.oscillators = [];
    this.gains = [];
    this.filterNode = null;
    this.voiceGain = null;
  }
}

/**
 * 核心音频合成与管理引擎
 */
export class SynthEngine {
  constructor() {
    this.ctx = null;
    this.activeVoices = {}; // 用 MIDI note number 作为 key 存储 Voice 实例
    
    // 默认全局合成器控制参数
    this.preset = 'piano';
    this.octaveOffset = 0;
    this.isSustainActive = false;
    this.sustainedNotes = new Set(); // 处于延音保持状态的音符
    
    this.envSettings = {
      attack: 0.01,
      decay: 0.3,
      sustain: 0.8,
      release: 0.5
    };
    
    this.filterSettings = {
      type: 'lowpass',
      cutoff: 8000,
      Q: 1.0
    };
    
    this.effectsSettings = {
      delayTime: 0.3,
      delayWet: 0.2,
      reverbWet: 0.25,
      distortion: 0.0 // 0 到 1
    };

    // 音频节点连线
    this.masterGain = null;
    this.distortionNode = null;
    this.filterNode = null;
    
    // 延迟效果节点
    this.delayNode = null;
    this.delayGain = null;
    this.delayFeedback = null;
    
    // 混响效果节点
    this.reverbConvolver = null;
    this.reverbWetGain = null;
    this.reverbDryGain = null;
    
    // 频谱/波形分析器
    this.analyserNode = null;
    
    // 录音节点与流目的
    this.recDestination = null;
    this.isRecording = false;
    this.recordedChunks = [];
    this.mediaRecorder = null;
    this.audioBufferForWav = []; // 用于导出高品质 WAV 文件的浮点音频缓冲
    this.recordingStartTime = 0;
    this.recordNode = null; // 用于收集录音音频块的 ScriptProcessorNode
  }

  /**
   * 初始化 AudioContext (必须由用户交互手势触发)
   */
  async init() {
    if (this.ctx) return;
    
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioContextClass({ latencyHint: 'interactive' });
    
    // 1. 频谱分析器
    this.analyserNode = this.ctx.createAnalyser();
    this.analyserNode.fftSize = 1024;
    
    // 2. 总音量增益
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(0.7, this.ctx.currentTime);
    
    // 3. 失真 (Distortion)
    this.distortionNode = this.ctx.createWaveShaper();
    this.distortionNode.curve = this.makeDistortionCurve(0);
    this.distortionNode.oversample = '4x';
    
    // 4. 延迟 (Delay)
    this.delayNode = this.ctx.createDelay(2.0);
    this.delayNode.delayTime.setValueAtTime(this.effectsSettings.delayTime, this.ctx.currentTime);
    this.delayFeedback = this.ctx.createGain();
    this.delayFeedback.gain.setValueAtTime(0.4, this.ctx.currentTime); // 40% 反馈
    this.delayGain = this.ctx.createGain();
    this.delayGain.gain.setValueAtTime(this.effectsSettings.delayWet, this.ctx.currentTime);
    
    // 延迟反馈回路连接: DelayNode -> Feedback -> DelayNode
    this.delayNode.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayNode);
    
    // 5. 拟真混响 (Reverb) - 采用多级并联立体声延迟来模拟三维空间，免去下载外部脉冲文件的耗时
    this.reverbWetGain = this.ctx.createGain();
    this.reverbWetGain.gain.setValueAtTime(this.effectsSettings.reverbWet, this.ctx.currentTime);
    this.reverbDryGain = this.ctx.createGain();
    this.reverbDryGain.gain.setValueAtTime(1.0 - this.effectsSettings.reverbWet, this.ctx.currentTime);
    
    // 串联一个简单的梳状滤波器组做简易混响效果
    const combDelays = [0.029, 0.037, 0.041, 0.047];
    const combGains = [];
    const reverbInput = this.ctx.createGain();
    const reverbOutput = this.ctx.createGain();
    
    combDelays.forEach(time => {
      const d = this.ctx.createDelay();
      d.delayTime.setValueAtTime(time, this.ctx.currentTime);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.65, this.ctx.currentTime); // 反馈增益
      
      reverbInput.connect(d).connect(reverbOutput);
      d.connect(g).connect(d); // 反馈自环
      combGains.push(g);
    });
    
    // 6. 录音通道
    this.recDestination = this.ctx.createMediaStreamDestination();
    
    // 7. 总链路架构: 
    // Voice(s) -> DistortionNode -> MasterGain (总控)
    // MasterGain -> (分流1) ReverbDryGain -> Analyser -> Output
    // MasterGain -> (分流2) reverbInput -> reverbOutput -> ReverbWetGain -> Analyser
    // MasterGain -> (分流3) DelayNode -> DelayGain -> Analyser
    // Analyser -> Output (喇叭) & Destination (录音目的地)
    
    this.masterGain.connect(this.distortionNode);
    
    // 干湿分流
    this.distortionNode.connect(this.reverbDryGain).connect(this.analyserNode);
    
    // 混响支路
    this.distortionNode.connect(reverbInput);
    reverbOutput.connect(this.reverbWetGain).connect(this.analyserNode);
    
    // 延迟支路
    this.distortionNode.connect(this.delayNode);
    this.delayGain.connect(this.analyserNode);
    this.delayNode.connect(this.delayGain);
    
    // 连接到物理扬声器
    this.analyserNode.connect(this.ctx.destination);
    
    // 同时连接到录音输出端
    this.analyserNode.connect(this.recDestination);
    
    // 8. 启用高品质 WAV 录制处理器
    await this.setupWavRecordingProcessor();
    
    // 解冻 Context
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  /**
   * 触发播放一个音符
   * @param {number} midiNote MIDI音符编号 (21~108)
   * @param {number} velocity 力度 (0~1)
   */
  noteOn(midiNote, velocity = 0.8) {
    if (!this.ctx) return;
    
    const shiftedNote = midiNote + (this.octaveOffset * 12);
    // 限制在合理 MIDI 键位内
    if (shiftedNote < 12 || shiftedNote > 127) return;
    
    // 将力度值代入音量计算
    const frequency = this.midiNoteToFrequency(shiftedNote);
    
    // 如果该按键已经在发声，先停止它
    if (this.activeVoices[midiNote]) {
      this.activeVoices[midiNote].destroy();
      delete this.activeVoices[midiNote];
    }
    
    // 实例化一个新 Voice
    const voice = new Voice(
      this.ctx,
      frequency,
      velocity,
      this.preset,
      this.masterGain, // 输入到总链中
      this.envSettings,
      this.filterSettings
    );
    
    this.activeVoices[midiNote] = voice;
    voice.start();
    
    // 延音记录清除
    this.sustainedNotes.delete(midiNote);
  }

  /**
   * 停止播放一个音符
   */
  noteOff(midiNote) {
    if (!this.ctx) return;
    
    const voice = this.activeVoices[midiNote];
    if (!voice) return;
    
    if (this.isSustainActive) {
      // 如果踩着延音踏板，先将它记录为延音保持状态，不真正 stop
      this.sustainedNotes.add(midiNote);
    } else {
      // 否则直接进入 ADSR 的 Release 阶段
      voice.stop(false);
      delete this.activeVoices[midiNote];
    }
  }

  /**
   * 触发一个在未来时间播放并释放的音符 (用于 Looper 自动播放)
   */
  triggerScheduledNote(midiNote, velocity, startTime, stopTime, presetName = null) {
    if (!this.ctx) return null;
    
    const frequency = this.midiNoteToFrequency(midiNote);
    const targetPreset = presetName || this.preset;
    
    const voice = new Voice(
      this.ctx,
      frequency,
      velocity,
      targetPreset,
      this.masterGain,
      this.envSettings,
      this.filterSettings,
      startTime
    );
    
    voice.start();
    voice.stop(false, stopTime);
    return voice;
  }

  /**
   * 踩下或释放延音踏板
   */
  setSustain(active) {
    this.isSustainActive = active;
    
    // 当抬起踏板时，所有被延音挂起的音符立即执行释放
    if (!active) {
      this.sustainedNotes.forEach(midiNote => {
        const voice = this.activeVoices[midiNote];
        if (voice) {
          voice.stop(false);
        }
        delete this.activeVoices[midiNote];
      });
      this.sustainedNotes.clear();
    }
  }

  /**
   * 实时调整弯音 (Pitch Bend)
   * @param {number} value 弯音值 (-1.0 到 1.0)
   */
  setPitchBend(value) {
    if (!this.ctx) return;
    
    const detuneCents = value * 200; // 弯音范围: ±2 个半音 (200 cents)
    const now = this.ctx.currentTime;
    
    Object.values(this.activeVoices).forEach(voice => {
      if (voice && voice.oscillators) {
        voice.oscillators.forEach(osc => {
          // 只修改主发声振荡器（非 LFO）
          if (osc.type !== 'sine' || osc.frequency.value > 15) { // 简单排除LFO振荡器
            osc.detune.setValueAtTime(detuneCents, now);
          }
        });
      }
    });
  }

  /**
   * 调制轮控制 (Modulation / Vibrato)
   * @param {number} value 调制量 (0.0 到 1.0)
   */
  setModulation(value) {
    if (!this.ctx) return;
    
    // 调制轮用来控制颤音深度或滤波器截止频率
    const now = this.ctx.currentTime;
    
    Object.values(this.activeVoices).forEach(voice => {
      if (voice && voice.preset === 'chiptune') {
        // chiptune LFO 深度映射
        const lfoGain = voice.gains[1]; // 第二个gain控制LFO强度
        if (lfoGain) {
          lfoGain.gain.setValueAtTime(12 + value * 60, now);
        }
      } else if (voice && voice.filterNode) {
        // 给其它音色加入微弱的截止频率调制
        const filterSweep = value * 2000;
        const currentCutoff = this.filterSettings.cutoff;
        voice.filterNode.frequency.setValueAtTime(currentCutoff + filterSweep, now);
      }
    });
  }

  // --- 属性更改器 ---

  setPreset(name) {
    this.preset = name;
    
    // 根据音色重设推荐的最佳 ADSR 与滤波器值，获得极佳的开箱即弹体验
    if (name === 'piano') {
      this.updateEnv('attack', 0.005);
      this.updateEnv('decay', 0.4);
      this.updateEnv('sustain', 0.7);
      this.updateEnv('release', 0.6);
      this.updateFilter('cutoff', 8000);
      this.updateFilter('Q', 1.0);
    } else if (name === 'saw') {
      this.updateEnv('attack', 0.05);
      this.updateEnv('decay', 0.5);
      this.updateEnv('sustain', 0.5);
      this.updateEnv('release', 0.4);
      this.updateFilter('cutoff', 2500);
      this.updateFilter('Q', 4.0);
    } else if (name === 'organ') {
      this.updateEnv('attack', 0.005);
      this.updateEnv('decay', 0.1);
      this.updateEnv('sustain', 1.0);
      this.updateEnv('release', 0.05);
      this.updateFilter('cutoff', 10000);
      this.updateFilter('Q', 0.5);
    } else if (name === 'pad') {
      this.updateEnv('attack', 1.2);
      this.updateEnv('decay', 0.8);
      this.updateEnv('sustain', 0.8);
      this.updateEnv('release', 2.0);
      this.updateFilter('cutoff', 1200);
      this.updateFilter('Q', 1.5);
    } else if (name === 'chiptune') {
      this.updateEnv('attack', 0.001);
      this.updateEnv('decay', 0.2);
      this.updateEnv('sustain', 0.4);
      this.updateEnv('release', 0.2);
      this.updateFilter('cutoff', 15000);
      this.updateFilter('Q', 0.5);
    }
  }

  updateEnv(param, value) {
    this.envSettings[param] = parseFloat(value);
  }

  updateFilter(param, value) {
    this.filterSettings[param] = parseFloat(value);
    
    // 实时更新当前正在播放的音符截止频率
    if (this.ctx && param === 'cutoff') {
      const now = this.ctx.currentTime;
      Object.values(this.activeVoices).forEach(voice => {
        if (voice && voice.filterNode) {
          voice.filterNode.frequency.setValueAtTime(parseFloat(value), now);
        }
      });
    }
    
    if (this.ctx && param === 'Q') {
      const now = this.ctx.currentTime;
      Object.values(this.activeVoices).forEach(voice => {
        if (voice && voice.filterNode) {
          voice.filterNode.Q.setValueAtTime(parseFloat(value), now);
        }
      });
    }
  }

  updateFilterType(type) {
    this.filterSettings.type = type;
    if (this.ctx) {
      Object.values(this.activeVoices).forEach(voice => {
        if (voice && voice.filterNode) {
          voice.filterNode.type = type;
        }
      });
    }
  }

  updateEffects(param, value) {
    this.effectsSettings[param] = parseFloat(value);
    const now = this.ctx ? this.ctx.currentTime : 0;
    
    if (!this.ctx) return;
    
    switch (param) {
      case 'delayTime':
        this.delayNode.delayTime.setValueAtTime(parseFloat(value), now);
        break;
      case 'delayWet':
        this.delayGain.gain.setValueAtTime(parseFloat(value), now);
        break;
      case 'reverbWet':
        this.reverbWetGain.gain.setValueAtTime(parseFloat(value), now);
        this.reverbDryGain.gain.setValueAtTime(1.0 - parseFloat(value), now);
        break;
      case 'distortion':
        this.distortionNode.curve = this.makeDistortionCurve(parseFloat(value) * 100);
        break;
    }
  }

  updateMasterVolume(val) {
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(parseFloat(val), this.ctx.currentTime);
    }
  }

  setOctave(val) {
    this.octaveOffset = Math.min(3, Math.max(-3, val));
  }

  // --- 鼓发声引擎 (Drum Synthesis Engine) ---

  createNoiseBuffer() {
    if (this.noiseBuffer) return this.noiseBuffer;
    if (!this.ctx) return null;
    
    const bufferSize = this.ctx.sampleRate * 2.0; // 2 seconds of noise
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  playDrum(padIndex, velocity = 0.8, time = null) {
    if (!this.ctx) return;
    
    // Ensure context is running (in case of suspension)
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    
    const triggerTime = time !== null ? time : this.ctx.currentTime;
    
    switch (padIndex) {
      case 0: // P1: Kick (Bass Drum)
        this.playKick(triggerTime, velocity);
        break;
      case 1: // P2: Snare Drum
        this.playSnare(triggerTime, velocity);
        break;
      case 2: // P3: Closed Hi-Hat
        this.playClosedHat(triggerTime, velocity);
        break;
      case 3: // P4: Open Hi-Hat
        this.playOpenHat(triggerTime, velocity);
        break;
      case 4: // P5: Hand Clap
        this.playClap(triggerTime, velocity);
        break;
      case 5: // P6: Tom Drum
        this.playTom(triggerTime, velocity);
        break;
      case 6: // P7: Cowbell
        this.playCowbell(triggerTime, velocity);
        break;
      case 7: // P8: Crash Cymbal
        this.playCrash(triggerTime, velocity);
        break;
    }
  }

  playKick(time, vel) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    
    osc.connect(gain);
    gain.connect(this.masterGain);
    
    osc.frequency.setValueAtTime(150, time);
    osc.frequency.exponentialRampToValueAtTime(0.01, time + 0.15);
    
    gain.gain.setValueAtTime(vel, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
    
    osc.start(time);
    osc.stop(time + 0.16);
  }

  playSnare(time, vel) {
    // 1. Drum head (shell) component
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(180, time);
    osc.frequency.exponentialRampToValueAtTime(100, time + 0.1);
    
    oscGain.gain.setValueAtTime(0.4 * vel, time);
    oscGain.gain.exponentialRampToValueAtTime(0.01, time + 0.1);
    
    osc.connect(oscGain).connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.11);
    
    // 2. Snare wires (noise) component
    const noise = this.createNoiseBuffer();
    if (noise) {
      const source = this.ctx.createBufferSource();
      source.buffer = noise;
      
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(1000, time);
      
      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.6 * vel, time);
      noiseGain.gain.exponentialRampToValueAtTime(0.01, time + 0.2);
      
      source.connect(filter).connect(noiseGain).connect(this.masterGain);
      source.start(time);
      source.stop(time + 0.21);
    }
  }

  playClosedHat(time, vel) {
    const noise = this.createNoiseBuffer();
    if (noise) {
      const source = this.ctx.createBufferSource();
      source.buffer = noise;
      
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(7000, time);
      
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.25 * vel, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
      
      source.connect(filter).connect(gain).connect(this.masterGain);
      source.start(time);
      source.stop(time + 0.06);
    }
  }

  playOpenHat(time, vel) {
    const noise = this.createNoiseBuffer();
    if (noise) {
      const source = this.ctx.createBufferSource();
      source.buffer = noise;
      
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(7000, time);
      
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.25 * vel, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.35);
      
      source.connect(filter).connect(gain).connect(this.masterGain);
      source.start(time);
      source.stop(time + 0.36);
    }
  }

  playClap(time, vel) {
    const noise = this.createNoiseBuffer();
    if (!noise) return;
    
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1000, time);
    filter.Q.setValueAtTime(1.5, time);
    
    const clapGain = this.ctx.createGain();
    clapGain.connect(filter).connect(this.masterGain);
    
    // Series of 4 quick pulses simulating hands clapping out of phase
    const pulses = [0, 0.015, 0.03, 0.045];
    pulses.forEach((delay) => {
      const source = this.ctx.createBufferSource();
      source.buffer = noise;
      
      const pulseGain = this.ctx.createGain();
      pulseGain.gain.setValueAtTime(0.55 * vel, time + delay);
      pulseGain.gain.exponentialRampToValueAtTime(0.01, time + delay + 0.014);
      
      source.connect(pulseGain).connect(clapGain);
      source.start(time + delay);
      source.stop(time + delay + 0.015);
    });
    
    // Final clap tail
    const tailSource = this.ctx.createBufferSource();
    tailSource.buffer = noise;
    const tailGain = this.ctx.createGain();
    tailGain.gain.setValueAtTime(0.55 * vel, time + 0.06);
    tailGain.gain.exponentialRampToValueAtTime(0.001, time + 0.25);
    tailSource.connect(tailGain).connect(clapGain);
    tailSource.start(time + 0.06);
    tailSource.stop(time + 0.26);
  }

  playTom(time, vel) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.connect(gain).connect(this.masterGain);
    
    osc.frequency.setValueAtTime(220, time);
    osc.frequency.exponentialRampToValueAtTime(80, time + 0.2);
    
    gain.gain.setValueAtTime(vel, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.25);
    
    osc.start(time);
    osc.stop(time + 0.26);
  }

  playCowbell(time, vel) {
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'square';
    osc1.frequency.setValueAtTime(540, time);
    
    const osc2 = this.ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.setValueAtTime(800, time);
    
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.4 * vel, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.25);
    
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1000, time);
    
    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(filter).connect(this.masterGain);
    
    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + 0.26);
    osc2.stop(time + 0.26);
  }

  playCrash(time, vel) {
    const noise = this.createNoiseBuffer();
    if (noise) {
      const source = this.ctx.createBufferSource();
      source.buffer = noise;
      
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(3000, time);
      
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.4 * vel, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 1.2);
      
      source.connect(filter).connect(gain).connect(this.masterGain);
      source.start(time);
      source.stop(time + 1.21);
    }
  }


  // --- 高保真录音机 (高兼容 WAV 文件输出) ---

  async setupWavRecordingProcessor() {
    const workletCode = `
      class RecorderProcessor extends AudioWorkletProcessor {
        process(inputs, outputs, parameters) {
          const input = inputs[0];
          if (input && input.length > 0) {
            const left = input[0];
            const right = input[1] || input[0];
            this.port.postMessage({
              left: left.slice(),
              right: right.slice()
            });
          }
          return true;
        }
      }
      registerProcessor('recorder-processor', RecorderProcessor);
    `;
    const blob = new Blob([workletCode], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    
    try {
      await this.ctx.audioWorklet.addModule(url);
      this.recordNode = new AudioWorkletNode(this.ctx, 'recorder-processor');
      this.recordNode.port.onmessage = (e) => {
        if (!this.isRecording) return;
        this.audioBufferForWav.push({
          left: e.data.left,
          right: e.data.right
        });
      };
      this.analyserNode.connect(this.recordNode);
      this.recordNode.connect(this.ctx.destination);
    } catch (err) {
      console.warn('AudioWorklet 加载失败，退回到 ScriptProcessorNode:', err);
      // Fallback for older browsers
      const bufferSize = 4096;
      this.recordNode = this.ctx.createScriptProcessor(bufferSize, 2, 2);
      this.recordNode.onaudioprocess = (e) => {
        if (!this.isRecording) return;
        const inputL = e.inputBuffer.getChannelData(0);
        const inputR = e.inputBuffer.getChannelData(1);
        this.audioBufferForWav.push({
          left: new Float32Array(inputL),
          right: new Float32Array(inputR)
        });
      };
      this.analyserNode.connect(this.recordNode);
      this.recordNode.connect(this.ctx.destination);
    }
  }

  startRecording() {
    if (!this.ctx || this.isRecording) return;
    
    this.isRecording = true;
    this.audioBufferForWav = [];
    this.recordedChunks = [];
    this.recordingStartTime = Date.now();
  }

  stopRecording() {
    if (!this.isRecording) return null;
    this.isRecording = false;
    
    // 制作 WAV 二进制流
    const wavBlob = this.encodeWAV(this.audioBufferForWav, this.ctx.sampleRate);
    const audioURL = URL.createObjectURL(wavBlob);
    
    return {
      blob: wavBlob,
      url: audioURL,
      duration: (Date.now() - this.recordingStartTime) / 1000
    };
  }

  /**
   * 将浮点音频数据封装为 16-bit 44.1kHz 双声道标准 WAV 二进制文件
   */
  encodeWAV(bufferList, sampleRate) {
    if (bufferList.length === 0) return new Blob();
    
    const bufferLength = bufferList[0].left.length;
    const totalSamples = bufferList.length * bufferLength;
    
    // 创建 WAV 数据写入缓冲区
    const arrayBuffer = new ArrayBuffer(44 + totalSamples * 4); // 16bit立体声，双声道共4个字节
    const view = new DataView(arrayBuffer);
    
    /* RIFF identifier */
    this.writeString(view, 0, 'RIFF');
    /* file length */
    view.setUint32(4, 36 + totalSamples * 4, true);
    /* RIFF type */
    this.writeString(view, 8, 'WAVE');
    /* format chunk identifier */
    this.writeString(view, 12, 'fmt ');
    /* format chunk length */
    view.setUint32(16, 16, true);
    /* sample format (raw) */
    view.setUint16(20, 1, true); // PCM - 整数
    /* channel count */
    view.setUint16(22, 2, true); // 立体声
    /* sample rate */
    view.setUint32(24, sampleRate, true);
    /* byte rate (sample rate * block align) */
    view.setUint32(28, sampleRate * 4, true);
    /* block align (channel count * bytes per sample) */
    view.setUint16(32, 4, true);
    /* bits per sample */
    view.setUint16(34, 16, true); // 16位
    /* data chunk identifier */
    this.writeString(view, 36, 'data');
    /* data chunk length */
    view.setUint32(40, totalSamples * 4, true);
    
    // 写入音频 PCM 采样点数据 (左右声道交错插空)
    let offset = 44;
    for (let i = 0; i < bufferList.length; i++) {
      const left = bufferList[i].left;
      const right = bufferList[i].right;
      for (let j = 0; j < bufferLength; j++) {
        // 浮点数限制在 -1 到 1 之间
        let sL = Math.max(-1, Math.min(1, left[j]));
        let sR = Math.max(-1, Math.min(1, right[j]));
        
        // 缩放到 16-bit 符号整数范围
        let intL = sL < 0 ? sL * 0x8000 : sL * 0x7FFF;
        let intR = sR < 0 ? sR * 0x8000 : sR * 0x7FFF;
        
        view.setInt16(offset, intL, true);
        view.setInt16(offset + 2, intR, true);
        offset += 4;
      }
    }
    
    return new Blob([view], { type: 'audio/wav' });
  }

  writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }

  // --- 工具函数 ---

  midiNoteToFrequency(note) {
    return 440 * Math.pow(2, (note - 69) / 12);
  }

  makeDistortionCurve(amount) {
    const k = typeof amount === 'number' ? amount : 50;
    const n_samples = 44100;
    const curve = new Float32Array(n_samples);
    const deg = Math.PI / 180;
    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / n_samples - 1;
      // 标准的 Sigmoid 波形饱和公式
      curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }
}

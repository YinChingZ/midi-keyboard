/* ==========================================================================
   Canvas 可视化模块 (瀑布流与示波器) - visuals.js
   ========================================================================== */

export class Visuals {
  constructor(canvas, synthEngine) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.synth = synthEngine;
    this.mode = 'waterfall'; // 'waterfall' | 'oscilloscope' | 'looper'
    
    // PhraseLooper reference & parameters
    this.looper = null;
    this.playheadRatio = 0;
    this.currentBeat = 1;
    this.beatFlashIntensity = 0; // 节拍击打视觉强度
    this.beatFlashColor = '#00ffd2';
    this.beatFlashIsDown = false;
    
    // 瀑布流音符管理
    // 数组中存储当前在屏幕上滑动的音符块
    this.fallingNotes = [];
    
    // 键位映射信息 (由 main.js 传入以精确对齐 Canvas 绘制)
    this.keyLayouts = {}; // { midiNote: { leftPercent, widthPercent, isBlack } }
    
    // 粒子发光特效 (用于按下按键时的底部火花)
    this.particles = [];
    
    this.animationId = null;
    this.isRunning = false;
    
    this.resizeCanvas();
    window.addEventListener('resize', () => this.resizeCanvas());
  }

  setLooper(looper) {
    this.looper = looper;
  }

  setMode(mode) {
    this.mode = mode;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  resizeCanvas() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.canvas.width = rect.width * window.devicePixelRatio;
    this.canvas.height = rect.height * window.devicePixelRatio;
    this.ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
  }

  /**
   * 更新琴键的物理定位尺寸 (供 Canvas 渲染对齐)
   */
  updateKeyLayouts(layouts) {
    this.keyLayouts = layouts;
  }

  /**
   * 当用户弹奏时，向 Canvas 注册一个新的音符块
   */
  triggerNoteOn(midiNote, isBlack) {
    const layout = this.keyLayouts[midiNote];
    if (!layout) return;

    // 音符块的颜色：白键采用梦幻蓝绿色，黑键采用炫粉红色
    const color = isBlack ? '#ff007f' : '#00ffd2';
    const shadowColor = isBlack ? 'rgba(255, 0, 127, 0.6)' : 'rgba(0, 255, 210, 0.6)';

    // 创建一个新的流光音符条
    // 从 Canvas 底部 (y = canvasHeight) 向上延伸
    const canvasHeight = this.canvas.height / window.devicePixelRatio;
    
    this.fallingNotes.push({
      midiNote: midiNote,
      xPercent: layout.leftPercent,
      wPercent: layout.widthPercent,
      y: canvasHeight, // 从底部开始
      height: 0,       // 初始高度为0，随着按压时间拉长
      color: color,
      shadowColor: shadowColor,
      active: true,    // 正在被按着
      isBlack: isBlack
    });

    // 产生发光粒子特效
    this.createParticles(midiNote, isBlack);
  }

  /**
   * 当按键松开时，截断音符条，使其随时间慢慢向上飘逝
   */
  triggerNoteOff(midiNote) {
    // 找到该音轨中最后一个激活的 note 并将其置为不活跃 (开始飘走)
    for (let i = this.fallingNotes.length - 1; i >= 0; i--) {
      const note = this.fallingNotes[i];
      if (note.midiNote === midiNote && note.active) {
        note.active = false;
        break;
      }
    }
  }

  /**
   * 触发鼓击视觉特效
   */
  triggerDrumHit(padIndex) {
    const canvasWidth = this.canvas.width / window.devicePixelRatio;
    
    // 根据鼓垫索引横向分布粒子源 (0~7 均分)
    const x = ((padIndex + 0.5) / 8) * canvasWidth;
    const y = 5; // 顶部边缘
    
    const colors = [
      '#ff3c3c', // P1: Kick
      '#ff7800', // P2: Snare
      '#ffdc00', // P3: C-Hat
      '#00ff96', // P4: O-Hat
      '#00c8ff', // P5: Clap
      '#b450ff', // P6: Tom
      '#ff50c8', // P7: Cowbell
      '#00ffd2'  // P8: Crash
    ];
    const color = colors[padIndex] || '#00ffd2';
    
    // 生成向下喷射的重力火花粒子
    for (let i = 0; i < 15; i++) {
      const angle = Math.PI * (0.25 + Math.random() * 0.5); // 向下放射 (45deg ~ 135deg)
      const speed = Math.random() * 3.5 + 1.5;
      this.particles.push({
        x: x,
        y: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: Math.random() * 2.5 + 1,
        color: color,
        alpha: 1.0,
        decay: Math.random() * 0.03 + 0.02
      });
    }
  }

  /**
   * 触发节拍击打视觉瞬态闪烁与粒子喷射
   */
  triggerBeatFlash(isDownbeat) {
    this.beatFlashIntensity = 1.0;
    this.beatFlashIsDown = isDownbeat;
    this.beatFlashColor = isDownbeat ? '#ff007f' : '#00ffd2';
    
    // 在 Looper 模式下，从中心向外喷射彩色粒子
    if (this.mode === 'looper') {
      const width = this.canvas.width / window.devicePixelRatio;
      const height = this.canvas.height / window.devicePixelRatio;
      const centerX = width / 2;
      const centerY = height / 2;
      const count = isDownbeat ? 16 : 8;
      
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
        const speed = isDownbeat ? 2.5 : 1.5;
        this.particles.push({
          x: centerX,
          y: centerY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          radius: Math.random() * 2 + 1.5,
          color: this.beatFlashColor,
          alpha: 0.8,
          decay: Math.random() * 0.02 + 0.015
        });
      }
    }
  }

  /**
   * 在按键底部生成火花粒子
   */
  createParticles(midiNote, isBlack) {
    const layout = this.keyLayouts[midiNote];
    if (!layout) return;

    const canvasWidth = this.canvas.width / window.devicePixelRatio;
    const canvasHeight = this.canvas.height / window.devicePixelRatio;
    
    const keyLeft = (layout.leftPercent / 100) * canvasWidth;
    const keyWidth = (layout.widthPercent / 100) * canvasWidth;
    const centerX = keyLeft + keyWidth / 2;
    
    const count = isBlack ? 6 : 10;
    const color = isBlack ? '#ff007f' : '#00ffd2';
    
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: centerX + (Math.random() - 0.5) * keyWidth * 0.8,
        y: canvasHeight - 2,
        vx: (Math.random() - 0.5) * 2,
        vy: -Math.random() * 3 - 1,
        radius: Math.random() * 2 + 1,
        color: color,
        alpha: 1.0,
        decay: Math.random() * 0.03 + 0.02
      });
    }
  }

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.loop();
  }

  stop() {
    this.isRunning = false;
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
    }
  }

  loop() {
    if (!this.isRunning) return;
    
    this.render();
    this.animationId = requestAnimationFrame(() => this.loop());
  }

  render() {
    if (this.mode === 'drumpads') return; // 鼓垫视图下暂停画布渲染，节省性能
    
    const width = this.canvas.width / window.devicePixelRatio;
    const height = this.canvas.height / window.devicePixelRatio;
    
    this.ctx.clearRect(0, 0, width, height);

    if (this.mode === 'waterfall') {
      this.renderWaterfall(width, height);
    } else if (this.mode === 'oscilloscope') {
      this.renderOscilloscope(width, height);
    } else if (this.mode === 'looper') {
      this.renderLooper(width, height);
    }
  }

  /**
   * 1. 渲染音符流光模式 (Waterfall/Piano Roll)
   */
  renderWaterfall(width, height) {
    const scrollSpeed = 2.2; // 向上滚动的像素速度 (每帧)
    
    // 绘制微弱的竖向背景格线做装饰
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.015)';
    this.ctx.lineWidth = 1;
    Object.values(this.keyLayouts).forEach(layout => {
      if (!layout.isBlack) {
        const x = (layout.leftPercent / 100) * width;
        this.ctx.beginPath();
        this.ctx.moveTo(x, 0);
        this.ctx.lineTo(x, height);
        this.ctx.stroke();
      }
    });

    // 渲染并更新粒子
    this.renderParticles();

    // 绘制流光音符条
    for (let i = this.fallingNotes.length - 1; i >= 0; i--) {
      const note = this.fallingNotes[i];
      
      const x = (note.xPercent / 100) * width;
      const w = (note.wPercent / 100) * width;
      
      this.ctx.save();
      
      // 霓虹发光滤镜
      this.ctx.shadowBlur = 10;
      this.ctx.shadowColor = note.shadowColor;
      
      // 渐变填充：顶部淡入
      const gradient = this.ctx.createLinearGradient(x, note.y - note.height, x, note.y);
      gradient.addColorStop(0, 'rgba(255,255,255,0.4)');
      gradient.addColorStop(0.1, note.color);
      // 越往顶部越透明，营造飘逝感
      const topFade = Math.max(0, (note.y - note.height) / height);
      gradient.addColorStop(1, this.hexToRgbA(note.color, 0.2 * topFade));
      
      this.ctx.fillStyle = gradient;
      
      // 绘制带圆角顶部的音符块
      this.ctx.beginPath();
      const radius = Math.min(w / 2, 4); // 圆角大小
      this.roundRect(this.ctx, x + 1, note.y - note.height, w - 2, note.height, radius);
      this.ctx.fill();
      
      this.ctx.restore();

      // 物理状态更新
      if (note.active) {
        // 如果按键还按着，音符块底部锚定在 canvas 底部，高度向上增加
        note.height += scrollSpeed;
      } else {
        // 如果松开了，整个音符块向上位移漂走
        note.y -= scrollSpeed;
      }

      // 如果音符块完全飘出屏幕上方，则从数组里销毁
      if (note.y - note.height < 0) {
        this.fallingNotes.splice(i, 1);
      }
    }
  }

  /**
   * 2. 渲染发光示波器与频谱柱状图模式
   */
  renderOscilloscope(width, height) {
    if (!this.synth || !this.synth.analyserNode) {
      // 若音频环境未激活，绘制一条静态水平中线
      this.ctx.strokeStyle = 'rgba(0, 255, 210, 0.3)';
      this.ctx.lineWidth = 2;
      this.ctx.beginPath();
      this.ctx.moveTo(0, height / 2);
      this.ctx.lineTo(width, height / 2);
      this.ctx.stroke();
      return;
    }

    const analyser = this.synth.analyserNode;
    const bufferLength = analyser.frequencyBinCount;
    
    // 获取时域（波形）与频域（频谱）数据
    const dataArrayTime = new Uint8Array(bufferLength);
    const dataArrayFreq = new Uint8Array(bufferLength);
    analyser.getByteTimeDomainData(dataArrayTime);
    analyser.getByteFrequencyData(dataArrayFreq);

    // --- A. 绘制频谱填充背景 (Frequency Spectrum in background) ---
    this.ctx.save();
    const barWidth = (width / (bufferLength * 0.4)); // 只显示中低频部分更具美感
    let barHeight;
    let x = 0;
    
    const specGradient = this.ctx.createLinearGradient(0, height, 0, height - 100);
    specGradient.addColorStop(0, 'rgba(0, 80, 100, 0)');
    specGradient.addColorStop(0.5, 'rgba(0, 255, 210, 0.05)');
    specGradient.addColorStop(1, 'rgba(0, 255, 210, 0.15)');
    
    this.ctx.fillStyle = specGradient;
    this.ctx.beginPath();
    this.ctx.moveTo(0, height);
    
    for (let i = 0; i < bufferLength * 0.4; i++) {
      barHeight = (dataArrayFreq[i] / 255) * (height * 0.7);
      const y = height - barHeight;
      this.ctx.lineTo(x, y);
      x += barWidth;
    }
    this.ctx.lineTo(width, height);
    this.ctx.closePath();
    this.ctx.fill();
    this.ctx.restore();

    // --- B. 绘制科技感示波器网格线 (Grid lines) ---
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.025)';
    this.ctx.lineWidth = 1;
    // 横网格
    for (let g = 0; g < height; g += 30) {
      this.ctx.beginPath();
      this.ctx.moveTo(0, g);
      this.ctx.lineTo(width, g);
      this.ctx.stroke();
    }
    // 竖网格
    for (let g = 0; g < width; g += 50) {
      this.ctx.beginPath();
      this.ctx.moveTo(g, 0);
      this.ctx.lineTo(g, height);
      this.ctx.stroke();
    }

    // --- C. 绘制前台霓虹波形曲线 (Waveform Curve) ---
    this.ctx.save();
    this.ctx.strokeStyle = '#00ffd2';
    this.ctx.shadowBlur = 8;
    this.ctx.shadowColor = 'rgba(0, 255, 210, 0.8)';
    this.ctx.lineWidth = 2.5;
    this.ctx.beginPath();

    const sliceWidth = width / bufferLength;
    let waveX = 0;

    for (let i = 0; i < bufferLength; i++) {
      // 振幅值缩放到 0 ~ 1 范围并映射到 canvas 高度
      const v = dataArrayTime[i] / 128.0;
      const waveY = (v * height) / 2;

      if (i === 0) {
        this.ctx.moveTo(waveX, waveY);
      } else {
        this.ctx.lineTo(waveX, waveY);
      }

      waveX += sliceWidth;
    }

    this.ctx.stroke();
    this.ctx.restore();

    // 渲染粒子
    this.renderParticles();
  }

  /**
   * 3. 渲染 Phrase Looper 径向循环显示
   */
  renderLooper(width, height) {
    const centerX = width / 2;
    const centerY = height / 2;

    if (!this.looper || (this.looper.state === 'IDLE' && this.looper.loopDuration <= 0)) {
      // 录音未就绪或未开始状态，画一条带有闪烁提示的圆环
      const radius = Math.min(width, height) * 0.35;
      
      this.ctx.strokeStyle = 'rgba(0, 255, 210, 0.15)';
      this.ctx.lineWidth = 2;
      this.ctx.beginPath();
      this.ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
      this.ctx.stroke();
      
      // 画刻度
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      this.ctx.lineWidth = 1;
      for (let i = 0; i < 8; i++) {
        const angle = (i / 8) * Math.PI * 2;
        this.ctx.beginPath();
        this.ctx.moveTo(centerX + Math.cos(angle) * (radius - 10), centerY + Math.sin(angle) * (radius - 10));
        this.ctx.lineTo(centerX + Math.cos(angle) * (radius + 10), centerY + Math.sin(angle) * (radius + 10));
        this.ctx.stroke();
      }
      
      this.ctx.fillStyle = 'rgba(0, 255, 210, 0.4)';
      this.ctx.font = 'bold 15px "Share Tech Mono", monospace';
      this.ctx.textAlign = 'center';
      this.ctx.textBaseline = 'middle';
      
      let msg = 'LOOPER IDLE';
      if (this.looper && this.looper.state === 'RECORDING') {
        msg = 'RECORDING...';
        // 红色呼吸发光外圈
        const pulse = 1.0 + Math.sin(Date.now() * 0.015) * 0.04;
        this.ctx.save();
        this.ctx.strokeStyle = '#ff007f';
        this.ctx.shadowBlur = 10;
        this.ctx.shadowColor = '#ff007f';
        this.ctx.lineWidth = 3;
        this.ctx.beginPath();
        this.ctx.arc(centerX, centerY, radius * pulse, 0, Math.PI * 2);
        this.ctx.stroke();
        this.ctx.restore();
      }
      this.ctx.fillText(msg, centerX, centerY);
      
      this.renderParticles();
      return;
    }

    const looper = this.looper;
    const now = this.synth.ctx.currentTime;
    const baseRadius = Math.min(width, height) * 0.28;
    
    // 动态计算当前的 loop 时长与播放进度比例
    let duration = looper.loopDuration;
    let ratio = this.playheadRatio;
    
    if (looper.state === 'RECORDING' && duration <= 0) {
      // 自由录音下以录制时长为当前周期
      duration = Math.max(0.1, now - looper.loopStartTime);
      ratio = 1.0; // 播放指针一直指向最前端的录音写入边缘
      
      const beatDuration = 60 / looper.bpm;
      this.currentBeat = (duration / beatDuration) + 1;
    } else if (looper.state === 'RECORDING' && duration > 0) {
      // 固定长度录音下以固定时长计算比例
      const elapsed = now - looper.loopStartTime;
      ratio = Math.max(0, Math.min(1.0, elapsed / duration));
      
      const beatDuration = 60 / looper.bpm;
      this.currentBeat = (elapsed / beatDuration) + 1;
    }
    
    // 绘制同心键位高度轨道 (对应钢琴音高分布)
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
    this.ctx.lineWidth = 1;
    for (let r = baseRadius - 40; r <= baseRadius + 45; r += 15) {
      if (r <= 0) continue; // 避免出现负半径导致 Canvas 报错
      this.ctx.beginPath();
      this.ctx.arc(centerX, centerY, r, 0, Math.PI * 2);
      this.ctx.stroke();
    }

    // 绘制小节/节拍发散网格线
    const beatDuration = 60 / looper.bpm;
    const beatsPerLoop = Math.round(duration / beatDuration);
    
    for (let i = 0; i < beatsPerLoop; i++) {
      const angle = (i / beatsPerLoop) * Math.PI * 2 - Math.PI / 2;
      const isBar = (i % looper.beatsPerBar === 0);
      
      this.ctx.strokeStyle = isBar ? 'rgba(0, 255, 210, 0.12)' : 'rgba(255, 255, 255, 0.03)';
      this.ctx.lineWidth = isBar ? 1.5 : 1;
      
      this.ctx.beginPath();
      this.ctx.moveTo(centerX + Math.cos(angle) * (baseRadius - 50), centerY + Math.sin(angle) * (baseRadius - 50));
      this.ctx.lineTo(centerX + Math.cos(angle) * (baseRadius + 65), centerY + Math.sin(angle) * (baseRadius + 65));
      this.ctx.stroke();
    }

    // 1. 渲染录音事件中的键盘已录制音符 (圆弧)
    looper.events.forEach(event => {
      if (event.type === 'note') {
        const startAngle = (event.time / duration) * Math.PI * 2 - Math.PI / 2;
        let endAngle = ((event.time + event.duration) / duration) * Math.PI * 2 - Math.PI / 2;
        
        if (endAngle < startAngle) {
          endAngle += Math.PI * 2;
        }
        
        const noteMin = 48;
        const noteMax = 84;
        const noteRange = noteMax - noteMin;
        const valPercent = noteRange > 0 ? (event.note - noteMin) / noteRange : 0.5;
        const radius = Math.max(5, baseRadius + (valPercent * 70 - 35));
        
        const isChiptune = event.preset === 'chiptune';
        const color = isChiptune ? '#ff00ea' : '#00ffd2';
        
        this.ctx.save();
        this.ctx.strokeStyle = color;
        this.ctx.lineWidth = 3.5;
        this.ctx.lineCap = 'round';
        this.ctx.shadowBlur = 6;
        this.ctx.shadowColor = color;
        
        this.ctx.beginPath();
        this.ctx.arc(centerX, centerY, radius, startAngle, endAngle);
        this.ctx.stroke();
        this.ctx.restore();
      }
      
      // 2. 渲染录制的鼓点事件 (色彩粒子圆点)
      else if (event.type === 'drum') {
        const angle = (event.time / duration) * Math.PI * 2 - Math.PI / 2;
        const radius = baseRadius + 50; // 最外圈轨道
        
        const drumColors = [
          '#ff3c3c', // P1: Kick
          '#ff7800', // P2: Snare
          '#ffdc00', // P3: C-Hat
          '#00ff96', // P4: O-Hat
          '#00c8ff', // P5: Clap
          '#b450ff', // P6: Tom
          '#ff50c8', // P7: Cowbell
          '#00ffd2'  // P8: Crash
        ];
        const color = drumColors[event.padIndex] || '#00ffd2';
        
        const x = centerX + Math.cos(angle) * radius;
        const y = centerY + Math.sin(angle) * radius;
        
        this.ctx.save();
        this.ctx.fillStyle = color;
        this.ctx.shadowBlur = 8;
        this.ctx.shadowColor = color;
        this.ctx.beginPath();
        this.ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        this.ctx.fill();
        this.ctx.restore();
      }
    });

    // 1.5 渲染当前正在弹奏录制（按下未松开）的音符圆弧 (实时增长)
    if (looper.activeNotes) {
      Object.values(looper.activeNotes).forEach(active => {
        const startAngle = (active.startTime / duration) * Math.PI * 2 - Math.PI / 2;
        
        // 当前录音所到达的相对位置
        const currentRelTime = (now - looper.loopStartTime) % (duration || 1);
        let endAngle = (currentRelTime / duration) * Math.PI * 2 - Math.PI / 2;
        
        if (endAngle < startAngle) {
          endAngle += Math.PI * 2;
        }
        
        const noteMin = 48;
        const noteMax = 84;
        const noteRange = noteMax - noteMin;
        const valPercent = noteRange > 0 ? (active.note - noteMin) / noteRange : 0.5;
        const radius = Math.max(5, baseRadius + (valPercent * 70 - 35));
        
        const isChiptune = active.preset === 'chiptune';
        const color = isChiptune ? '#ff00ea' : '#00ffd2';
        
        this.ctx.save();
        this.ctx.strokeStyle = color;
        this.ctx.lineWidth = 3.5;
        this.ctx.lineCap = 'round';
        this.ctx.shadowBlur = 6;
        this.ctx.shadowColor = color;
        
        this.ctx.beginPath();
        this.ctx.arc(centerX, centerY, radius, startAngle, endAngle);
        this.ctx.stroke();
        this.ctx.restore();
      });
    }

    // 3. 渲染扫掠式时间播放指针 (Playhead Line & Cursor)
    const sweepAngle = ratio * Math.PI * 2 - Math.PI / 2;
    this.ctx.save();
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    this.ctx.lineWidth = 2;
    this.ctx.beginPath();
    this.ctx.moveTo(centerX + Math.cos(sweepAngle) * (baseRadius - 50), centerY + Math.sin(sweepAngle) * (baseRadius - 50));
    this.ctx.lineTo(centerX + Math.cos(sweepAngle) * (baseRadius + 60), centerY + Math.sin(sweepAngle) * (baseRadius + 60));
    this.ctx.stroke();
    
    // 指针顶部的发光头
    const headX = centerX + Math.cos(sweepAngle) * (baseRadius + 50);
    const headY = centerY + Math.sin(sweepAngle) * (baseRadius + 50);
    this.ctx.fillStyle = '#fff';
    this.ctx.shadowBlur = 8;
    this.ctx.shadowColor = '#00ffd2';
    this.ctx.beginPath();
    this.ctx.arc(headX, headY, 3.5, 0, Math.PI * 2);
    this.ctx.fill();
    this.ctx.restore();

    // 3.5 渲染从中心向外扩散的节拍冲击波 (Radial expanding wave)
    if (this.beatFlashIntensity > 0) {
      const waveRadius = (baseRadius - 50) + (1.0 - this.beatFlashIntensity) * (baseRadius + 100);
      this.ctx.save();
      this.ctx.strokeStyle = this.beatFlashColor;
      this.ctx.lineWidth = this.beatFlashIsDown ? 3.0 : 1.5;
      this.ctx.globalAlpha = this.beatFlashIntensity * 0.45;
      this.ctx.shadowBlur = 15;
      this.ctx.shadowColor = this.beatFlashColor;
      
      this.ctx.beginPath();
      this.ctx.arc(centerX, centerY, waveRadius, 0, Math.PI * 2);
      this.ctx.stroke();
      this.ctx.restore();
      
      this.beatFlashIntensity = Math.max(0, this.beatFlashIntensity - 0.04);
    }

    // 4. 拟真中心发光状态核心 (State Core)
    this.ctx.save();
    let coreColor = 'rgba(0, 255, 210, 0.12)';
    let coreGlow = '#00ffd2';
    let stateLabel = 'PLAY';
    
    if (looper.state === 'RECORDING') {
      coreColor = 'rgba(255, 0, 127, 0.18)';
      coreGlow = '#ff007f';
      stateLabel = 'REC';
    } else if (looper.state === 'OVERDUB') {
      coreColor = 'rgba(255, 120, 0, 0.18)';
      coreGlow = '#ff7800';
      stateLabel = 'DUB';
    }
    
    const corePulse = 1.0 + (looper.state === 'RECORDING' || looper.state === 'OVERDUB' ? Math.sin(Date.now() * 0.015) * 0.03 : 0);
    const coreRadius = (baseRadius - 50) * corePulse;
    
    this.ctx.fillStyle = coreColor;
    this.ctx.strokeStyle = coreGlow;
    this.ctx.lineWidth = 2.5;
    this.ctx.shadowBlur = 10;
    this.ctx.shadowColor = coreGlow;
    this.ctx.beginPath();
    this.ctx.arc(centerX, centerY, Math.max(10, coreRadius), 0, Math.PI * 2);
    this.ctx.fill();
    this.ctx.stroke();
    this.ctx.restore();

    // 绘制核心状态文字
    this.ctx.fillStyle = '#fff';
    this.ctx.font = 'bold 18px "Share Tech Mono", monospace';
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';
    this.ctx.fillText(stateLabel, centerX, centerY - 8);
    
    // 绘制 BPM 与拍数进度
    this.ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    this.ctx.font = '10px "Share Tech Mono", monospace';
    this.ctx.fillText(`${Math.round(looper.bpm)} BPM`, centerX, centerY + 10);
    this.ctx.fillText(`BEAT: ${this.currentBeat.toFixed(1)}`, centerX, centerY + 22);

    // 渲染粒子
    this.renderParticles();
  }

  /**
   * 渲染底部粒子火花
   */
  renderParticles() {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      this.ctx.save();
      this.ctx.globalAlpha = p.alpha;
      this.ctx.fillStyle = p.color;
      this.ctx.shadowBlur = 4;
      this.ctx.shadowColor = p.color;
      
      this.ctx.beginPath();
      this.ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      this.ctx.fill();
      this.ctx.restore();
      
      // 更新状态
      p.x += p.vx;
      p.y += p.vy;
      p.alpha -= p.decay;
      
      // 销毁衰减完毕的粒子
      if (p.alpha <= 0) {
        this.particles.splice(i, 1);
      }
    }
  }

  // --- 辅助工具 ---
  
  roundRect(ctx, x, y, width, height, radius) {
    if (width <= 0 || height <= 0) return;
    if (width < 2 * radius) radius = width / 2;
    if (height < 2 * radius) radius = height / 2;
    radius = Math.max(0, radius);
    
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
    ctx.closePath();
  }

  hexToRgbA(hex, alpha) {
    let c;
    if (/^#([A-Fa-f0-9]{3}){1,2}$/.test(hex)) {
      c = hex.substring(1).split('');
      if (c.length === 3) {
        c = [c[0], c[0], c[1], c[1], c[2], c[2]];
      }
      c = '0x' + c.join('');
      return 'rgba(' + [(c >> 16) & 255, (c >> 8) & 255, c & 255].join(',') + ',' + alpha + ')';
    }
    return hex;
  }
}

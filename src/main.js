/* ==========================================================================
   主控制与交互逻辑 - main.js
   ========================================================================== */

import '../src/style.css';
import { SynthEngine } from './audio.js';
import { Visuals } from './visuals.js';
import { MidiAccessManager } from './midi.js';
import { PhraseLooper } from './looper.js';

// 1. 初始化引擎实例
const synth = new SynthEngine();
const looper = new PhraseLooper(synth);
let visuals = null;
let midi = null;

// 音频上下文初始化锁 (防浏览器静音策略)
let isAudioInitialized = false;

// 电脑按键映射表
const KEY_MAP = {
  'KeyA': 48, // C3
  'KeyW': 49, // C#3
  'KeyS': 50, // D3
  'KeyE': 51, // D#3
  'KeyD': 52, // E3
  'KeyF': 53, // F3
  'KeyT': 54, // F#3
  'KeyG': 55, // G3
  'KeyY': 56, // G#3
  'KeyH': 57, // A3
  'KeyU': 58, // A#3
  'KeyJ': 59, // B3
  'KeyK': 60, // C4
  'KeyO': 61, // C#4
  'KeyL': 62, // D4
  'KeyP': 63, // D#4
  'Semicolon': 64, // E4
  'Quote': 65, // F4
  'KeyX': 'octave-up',
  'KeyZ': 'octave-down',
  'Space': 'sustain',
  // QWERTY 数字键映射鼓垫
  'Digit1': 'drum-0',
  'Digit2': 'drum-1',
  'Digit3': 'drum-2',
  'Digit4': 'drum-3',
  'Digit5': 'drum-4',
  'Digit6': 'drum-5',
  'Digit7': 'drum-6',
  'Digit8': 'drum-7'
};

// 追踪当前电脑按键弹奏状态，防止 keydown 连发触发爆音
const pressedComputerKeys = {};

// 缓存录制的音频
let recordedAudio = null;
let playbackAudio = null;

// 2. DOM 元素缓存
const mainLCD = document.getElementById('main-lcd');
const lcdStatus = document.getElementById('lcd-status');
const lcdMidiIndicator = document.getElementById('lcd-midi-indicator');
const lcdPresetName = document.getElementById('lcd-preset-name');
const lcdNotePlayed = document.getElementById('lcd-note-played');
const lcdVelocity = document.getElementById('lcd-velocity');

const octaveValueEl = document.getElementById('octave-value');
const octDownBtn = document.getElementById('oct-down-btn');
const octUpBtn = document.getElementById('oct-up-btn');

const keyboardContainer = document.getElementById('piano-keyboard');
const showHelpersCheckbox = document.getElementById('show-helpers-checkbox');
const sustainIndicator = document.getElementById('sustain-indicator');

// 录音按钮
const recBtn = document.getElementById('rec-btn');
const stopBtn = document.getElementById('stop-btn');
const playBtn = document.getElementById('play-btn');
const downloadBtn = document.getElementById('download-btn');
const masterVolumeSlider = document.getElementById('master-volume');
const volPercentageEl = document.getElementById('vol-display');

// 效果参数滑块 & 旋钮
const attackSlider = document.getElementById('env-attack');
const decaySlider = document.getElementById('env-decay');
const sustainSlider = document.getElementById('env-sustain');
const releaseSlider = document.getElementById('env-release');

// 3. 初始化入口
window.addEventListener('DOMContentLoaded', () => {
  // 生成琴键
  generateKeys();
  
  // 初始化 Canvas 渲染层
  const canvas = document.getElementById('visualizer-canvas');
  visuals = new Visuals(canvas, synth);
  visuals.setLooper(looper);
  initLooperCallbacks();
  visuals.start();
  visuals.setMode('drumpads');
  
  // 计算琴键坐标供 Canvas 绘制对齐
  updateVisualsKeyLayout();
  
  // 绑定交互事件
  bindUIEvents();
  bindKeyboardEvents();
  initDragKnobs();
  initWheels();
  
  // 初始化 MIDI 接入
  initMidi();
  
  // 窗口改变尺寸时重新计算琴键百分比坐标
  window.addEventListener('resize', () => {
    setTimeout(updateVisualsKeyLayout, 200);
  });
});

// 确保在所有资源和样式加载完后，以及延时后重新精确测量，防止折行或未排版导致测量为0
window.addEventListener('load', () => {
  updateVisualsKeyLayout();
  setTimeout(updateVisualsKeyLayout, 300);
});

/**
 * 确保音频环境就绪 (由用户首次点击/按键解冻)
 */
async function ensureAudioContext() {
  if (isAudioInitialized) return;
  
  try {
    await synth.init();
    isAudioInitialized = true;
    updateLCD('ENGINE OK', null);
  } catch (err) {
    console.error('音频引擎启动失败:', err);
    updateLCD('ERR: AUDIO BLOCKED', null);
  }
}

/**
 * 更新 LCD 液晶显示面板数据
 */
function updateLCD(status, mainText, noteName = null, vel = null) {
  if (status) lcdStatus.textContent = status.toUpperCase();
  if (mainText) lcdPresetName.textContent = mainText.toUpperCase();
  if (noteName !== null) lcdNotePlayed.textContent = `NOTE: ${noteName}`;
  if (vel !== null) lcdVelocity.textContent = `VEL: ${Math.round(vel)}`;
}

// 4. 琴键生成逻辑 (C3 到 C6 共 37 键)
const WHITE_NOTES = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84];
const BLACK_NOTES = [49, 51, 54, 56, 58, 61, 63, 66, 68, 70, 73, 75, 78, 80, 82];

// 琴键的音符名称与键盘字符标签映射
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const KEYBOARD_HELPERS = {
  48: 'A', 49: 'W', 50: 'S', 51: 'E', 52: 'D', 53: 'F', 54: 'T', 55: 'G', 
  56: 'Y', 57: 'H', 58: 'U', 59: 'J', 60: 'K', 61: 'O', 62: 'L', 63: 'P', 
  64: ';', 65: "'"
};

function getNoteNameWithOctave(midiNote) {
  const name = NOTE_NAMES[midiNote % 12];
  const octave = Math.floor(midiNote / 12) - 1;
  return `${name}${octave}`;
}

function generateKeys() {
  keyboardContainer.innerHTML = '';
  
  // 计算白键总数
  const totalWhiteKeys = WHITE_NOTES.length;
  
  // 1. 生成并放置所有白键 (Flex 布局自动平分宽度)
  const whiteKeyElements = {};
  WHITE_NOTES.forEach((note, index) => {
    const key = document.createElement('div');
    key.className = 'piano-key white-key';
    key.dataset.note = note;
    
    // 键名提示标签
    const label = document.createElement('span');
    label.className = 'key-label';
    const helper = KEYBOARD_HELPERS[note] || '';
    label.textContent = helper ? `${helper}\n(${getNoteNameWithOctave(note)})` : getNoteNameWithOctave(note);
    key.appendChild(label);
    
    keyboardContainer.appendChild(key);
    whiteKeyElements[note] = key;
  });

  // 2. 生成并绝对定位所有黑键
  BLACK_NOTES.forEach((note) => {
    const key = document.createElement('div');
    key.className = 'piano-key black-key';
    key.dataset.note = note;

    // 提示标签
    const label = document.createElement('span');
    label.className = 'key-label';
    const helper = KEYBOARD_HELPERS[note] || '';
    label.textContent = helper || '';
    key.appendChild(label);

    // 物理定位：计算黑键应该坐在哪两个白键的交界缝隙上
    // 例如 C#3 (49) 位于 C3 (48) 和 D3 (50) 之间
    // C3 在白键列表中的 index 是 0
    const prevWhiteNote = note - 1;
    const prevWhiteIndex = WHITE_NOTES.indexOf(prevWhiteNote);
    
    if (prevWhiteIndex !== -1) {
      // 黑键的左侧百分比偏移 = (前一个白键索引 + 1) * (100 / 总白键数) - (黑键宽度百分比 / 2)
      // 白键单宽比例:
      const whiteKeyWidthPercent = 100 / totalWhiteKeys;
      const blackKeyWidthPercent = 3.2; // 匹配 style.css 中的宽度 3.2%
      
      const leftOffset = (prevWhiteIndex + 1) * whiteKeyWidthPercent - (blackKeyWidthPercent / 2);
      key.style.left = `${leftOffset}%`;
    }

    keyboardContainer.appendChild(key);
  });
}

/**
 * 测量每一个 DOM 琴键的 left 和 width 百分比，同步到 Canvas 模块进行瀑布流对齐绘制
 */
function updateVisualsKeyLayout() {
  if (!visuals) return;

  const keyboardRect = keyboardContainer.getBoundingClientRect();
  if (!keyboardRect.width || keyboardRect.width === 0) return; // 容错处理：若还未渲染，跳过本次测量，防止 NaN

  const layouts = {};
  
  const keyEls = keyboardContainer.querySelectorAll('.piano-key');
  keyEls.forEach(keyEl => {
    const note = parseInt(keyEl.dataset.note);
    const rect = keyEl.getBoundingClientRect();
    
    // 计算相对于键盘容器的百分比位置
    const leftPercent = ((rect.left - keyboardRect.left) / keyboardRect.width) * 100;
    const widthPercent = (rect.width / keyboardRect.width) * 100;
    const isBlack = keyEl.classList.contains('black-key');
    
    layouts[note] = {
      leftPercent,
      widthPercent,
      isBlack
    };
  });
  
  visuals.updateKeyLayouts(layouts);
}

// 5. 钢琴弹奏交互核心绑定
function handleNoteOn(note, velocity = 0.8, fromMidi = false) {
  ensureAudioContext();
  
  // 自愈保护：如果弹奏时发现该琴键在 Canvas 可视化中的宽度未测量或为 0，立即重新测算一次，避免瀑布流无法显示
  if (visuals && (!visuals.keyLayouts[note] || visuals.keyLayouts[note].widthPercent === 0)) {
    updateVisualsKeyLayout();
  }
  
  synth.noteOn(note, velocity);
  
  // 触发视觉点亮
  const keyEl = keyboardContainer.querySelector(`[data-note="${note}"]`);
  if (keyEl) {
    keyEl.classList.add('active');
  }
  
  // 触发 Canvas 瀑布流绘制
  const isBlack = BLACK_NOTES.includes(note);
  if (visuals) {
    visuals.triggerNoteOn(note, isBlack);
  }
  
  // 更新 LCD 面板
  const noteName = getNoteNameWithOctave(note + (synth.octaveOffset * 12));
  updateLCD(
    fromMidi ? 'MIDI PLAY' : 'KEY PLAY', 
    null, 
    noteName, 
    velocity * 127
  );
  
  // Feed into looper
  if (looper && (looper.state === 'RECORDING' || looper.state === 'OVERDUB')) {
    looper.recordNoteOn(note, velocity);
  }
}

function handleNoteOff(note) {
  synth.noteOff(note);
  
  // 视觉灭灯
  const keyEl = keyboardContainer.querySelector(`[data-note="${note}"]`);
  if (keyEl) {
    keyEl.classList.remove('active');
  }
  
  // Canvas 音符截断
  if (visuals) {
    visuals.triggerNoteOff(note);
  }
  
  // Feed into looper
  if (looper && (looper.state === 'RECORDING' || looper.state === 'OVERDUB')) {
    looper.recordNoteOff(note);
  }
}

// --- 鼓垫触发逻辑与显示映射 (Drum Pad Handling) ---
const DRUM_NAMES = [
  'KICK DRUM', 'SNARE DRUM', 'CLOSED HI-HAT', 'OPEN HI-HAT', 
  'HAND CLAP', 'TOM DRUM', 'COWBELL', 'CRASH CYMBAL'
];

function triggerDrumPad(padIndex, velocity = 0.8) {
  ensureAudioContext();
  
  // 播放声音
  synth.playDrum(padIndex, velocity);
  
  // 点亮鼓垫 UI
  const padEl = document.querySelector(`.drum-pad-large[data-pad="${padIndex}"]`);
  if (padEl) {
    padEl.classList.add('active');
  }
  
  // 触发视觉粒子
  if (visuals) {
    visuals.triggerDrumHit(padIndex);
  }
  
  // LCD 屏显反馈
  updateLCD('DRUM TRIGGER', `DRUM: ${DRUM_NAMES[padIndex]}`, null, velocity * 127);
  
  // Feed into looper
  if (looper && (looper.state === 'RECORDING' || looper.state === 'OVERDUB')) {
    looper.recordDrumHit(padIndex, velocity);
  }
}

// 释放击打视觉
function releaseDrumPadVisual(padIndex) {
  const padEl = document.querySelector(`.drum-pad-large[data-pad="${padIndex}"]`);
  if (padEl) {
    padEl.classList.remove('active');
  }
}

// 6. UI 事件监听 (预设、八度、辅助、录音)
function bindUIEvents() {
  // 鼓垫击打事件绑定 (鼠标/触屏)
  const drumPads = document.querySelectorAll('.drum-pad-large');
  drumPads.forEach(pad => {
    const padIndex = parseInt(pad.dataset.pad);
    
    // 鼠标点击
    pad.addEventListener('mousedown', (e) => {
      e.preventDefault();
      ensureAudioContext();
      triggerDrumPad(padIndex, 0.9);
      
      const handleMouseUp = () => {
        releaseDrumPadVisual(padIndex);
        document.removeEventListener('mouseup', handleMouseUp);
      };
      document.addEventListener('mouseup', handleMouseUp);
    });
    
    // 触屏击打
    pad.addEventListener('touchstart', (e) => {
      e.preventDefault();
      ensureAudioContext();
      triggerDrumPad(padIndex, 0.95);
      
      const handleTouchEnd = () => {
        releaseDrumPadVisual(padIndex);
        document.removeEventListener('touchend', handleTouchEnd);
      };
      document.addEventListener('touchend', handleTouchEnd);
    }, { passive: false });
  });

  // 音色选择
  const presetBtns = document.querySelectorAll('.preset-btn');
  presetBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      ensureAudioContext();
      
      presetBtns.forEach(b => b.classList.remove('active'));
      e.target.classList.add('active');
      
      const pName = e.target.dataset.preset;
      synth.setPreset(pName);
      
      // 同步音量 ADSR 滑块数值
      syncSlidersFromSynth();
      
      // 更新 LCD 显示音色
      const presetNum = Array.from(presetBtns).indexOf(e.target) + 1;
      updateLCD('PRESET LOADED', `0${presetNum}: ${e.target.textContent}`);
    });
  });

  // 八度偏移
  octDownBtn.addEventListener('click', () => {
    ensureAudioContext();
    synth.setOctave(synth.octaveOffset - 1);
    octaveValueEl.textContent = (synth.octaveOffset > 0 ? '+' : '') + synth.octaveOffset;
    updateLCD('OCTAVE SHIFT', `OCTAVE: ${synth.octaveOffset}`);
  });

  octUpBtn.addEventListener('click', () => {
    ensureAudioContext();
    synth.setOctave(synth.octaveOffset + 1);
    octaveValueEl.textContent = (synth.octaveOffset > 0 ? '+' : '') + synth.octaveOffset;
    updateLCD('OCTAVE SHIFT', `OCTAVE: ${synth.octaveOffset}`);
  });

  // 琴键按键提示开关
  showHelpersCheckbox.addEventListener('change', (e) => {
    if (e.target.checked) {
      keyboardContainer.classList.remove('hide-helpers');
    } else {
      keyboardContainer.classList.add('hide-helpers');
    }
  });

  // 可视化 Tab 切换与鼓垫大视图联动
  const visTabs = document.querySelectorAll('.vis-tab');
  const padsView = document.getElementById('pads-view');
  const visualizerCanvas = document.getElementById('visualizer-canvas');
  const looperView = document.getElementById('looper-view');
  
  visTabs.forEach(tab => {
    tab.addEventListener('click', (e) => {
      visTabs.forEach(t => t.classList.remove('active'));
      e.target.classList.add('active');
      const mode = e.target.dataset.mode;
      
      // Toggle looper view visibility
      if (looperView) {
        looperView.style.display = mode === 'looper' ? 'flex' : 'none';
      }
      
      if (mode === 'drumpads') {
        padsView.style.display = 'flex';
        visualizerCanvas.style.display = 'none';
        if (visuals) {
          visuals.setMode(mode);
        }
      } else {
        padsView.style.display = 'none';
        visualizerCanvas.style.display = 'block';
        if (visuals) {
          visuals.setMode(mode);
          updateVisualsKeyLayout();
        }
      }
    });
  });

  // 鼠标与触控点击钢琴物理按键
  keyboardContainer.addEventListener('mousedown', (e) => {
    const key = e.target.closest('.piano-key');
    if (!key) return;
    
    const note = parseInt(key.dataset.note);
    handleNoteOn(note, 0.8);
    
    // 鼠标拖动刮奏支持 (Slicing Play)
    const handleMouseOver = (evt) => {
      const activeKey = evt.target.closest('.piano-key');
      if (activeKey) {
        const activeNote = parseInt(activeKey.dataset.note);
        if (!synth.activeVoices[activeNote]) {
          // 先关闭全部没有踩延音的键，然后弹当前键
          Object.keys(synth.activeVoices).forEach(k => {
            const num = parseInt(k);
            if (num !== activeNote && !synth.isSustainActive) {
              handleNoteOff(num);
            }
          });
          handleNoteOn(activeNote, 0.8);
        }
      }
    };
    
    const handleMouseUp = () => {
      document.removeEventListener('mouseover', handleMouseOver);
      document.removeEventListener('mouseup', handleMouseUp);
      // 松开刚才按下的这个音符
      handleNoteOff(note);
      // 同时关闭其它正在刮奏发声的音符 (除延音挂起的外)
      Object.keys(synth.activeVoices).forEach(k => {
        if (!synth.isSustainActive) {
          handleNoteOff(parseInt(k));
        }
      });
    };
    
    document.addEventListener('mouseover', handleMouseOver);
    document.addEventListener('mouseup', handleMouseUp);
  });

  // 触屏滑动支持 (Touch Play)
  keyboardContainer.addEventListener('touchstart', (e) => {
    e.preventDefault(); // 阻止缩放与默认滑动
    ensureAudioContext();
    
    const handleTouchMove = (evt) => {
      const touch = evt.touches[0];
      const element = document.elementFromPoint(touch.clientX, touch.clientY);
      const activeKey = element ? element.closest('.piano-key') : null;
      
      if (activeKey) {
        const activeNote = parseInt(activeKey.dataset.note);
        if (!synth.activeVoices[activeNote]) {
          // 松开其它非延音
          Object.keys(synth.activeVoices).forEach(k => {
            const num = parseInt(k);
            if (num !== activeNote && !synth.isSustainActive) {
              handleNoteOff(num);
            }
          });
          handleNoteOn(activeNote, 0.85);
        }
      }
    };
    
    const handleTouchEnd = () => {
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('touchend', handleTouchEnd);
      
      Object.keys(synth.activeVoices).forEach(k => {
        if (!synth.isSustainActive) {
          handleNoteOff(parseInt(k));
        }
      });
    };
    
    document.addEventListener('touchmove', handleTouchMove);
    document.addEventListener('touchend', handleTouchEnd);
    
    // 触发首个按键
    const key = e.target.closest('.piano-key');
    if (key) {
      handleNoteOn(parseInt(key.dataset.note), 0.85);
    }
  }, { passive: false });

  // 总音量控制
  masterVolumeSlider.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    synth.updateMasterVolume(val);
    volPercentageEl.textContent = `${Math.round(val * 100)}%`;
  });

  // Envelope ADSR 滑动条输入
  attackSlider.addEventListener('input', (e) => synth.updateEnv('attack', e.target.value));
  decaySlider.addEventListener('input', (e) => synth.updateEnv('decay', e.target.value));
  sustainSlider.addEventListener('input', (e) => synth.updateEnv('sustain', e.target.value));
  releaseSlider.addEventListener('input', (e) => synth.updateEnv('release', e.target.value));

  // 滤波器类型切换
  const filterTypeBtns = document.querySelectorAll('.toggle-btn');
  filterTypeBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      ensureAudioContext();
      filterTypeBtns.forEach(b => b.classList.remove('active'));
      e.target.classList.add('active');
      synth.updateFilterType(e.target.dataset.filter);
      updateLCD('FILTER EDIT', `TYPE: ${e.target.textContent}`);
    });
  });

  // 录音机控制绑定
  recBtn.addEventListener('click', async () => {
    await ensureAudioContext();
    synth.startRecording();
    
    recBtn.classList.add('recording');
    recBtn.textContent = '● REC...';
    stopBtn.disabled = false;
    recBtn.disabled = true;
    playBtn.disabled = true;
    downloadBtn.disabled = true;
    
    updateLCD('RECORDING STARTED', 'RECORDING LIVE...');
  });

  stopBtn.addEventListener('click', () => {
    recordedAudio = synth.stopRecording();
    
    recBtn.classList.remove('recording');
    recBtn.textContent = '● REC';
    recBtn.disabled = false;
    stopBtn.disabled = true;
    
    if (recordedAudio) {
      playBtn.disabled = false;
      downloadBtn.disabled = false;
      updateLCD('REC COMPLETED', `TIME: ${recordedAudio.duration.toFixed(1)}S`);
    } else {
      updateLCD('REC EMPTY', 'NO AUDIO RECORDED');
    }
  });

  playBtn.addEventListener('click', () => {
    if (!recordedAudio) return;
    
    if (playbackAudio) {
      playbackAudio.pause();
    }
    
    playbackAudio = new Audio(recordedAudio.url);
    playbackAudio.play();
    updateLCD('PLAYBACK', 'PLAYING RECORDING');
    
    playbackAudio.onended = () => {
      updateLCD('SYSTEM READY', null);
    };
  });

  downloadBtn.addEventListener('click', () => {
    if (!recordedAudio) return;
    
    const a = document.createElement('a');
    a.href = recordedAudio.url;
    a.download = `antigravity_synth_perf_${Date.now()}.wav`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    updateLCD('AUDIO EXPORTED', 'WAV DOWNLOADED');
  });

  // --- 实时乐句循环器 (Phrase Looper) 交互绑定 ---
  const pedalRecPlayBtn = document.getElementById('pedal-rec-play-btn');
  const loopOverdubBtn = document.getElementById('loop-overdub-btn');
  const loopUndoBtn = document.getElementById('loop-undo-btn');
  const loopClearBtn = document.getElementById('loop-clear-btn');
  const globalMetroBtn = document.getElementById('global-metro-btn');
  const loopSyncCheckbox = document.getElementById('loop-sync-checkbox');
  const loopQuantizeCheckbox = document.getElementById('loop-quantize-checkbox');
  const loopBarsSelect = document.getElementById('loop-bars-select');

  pedalRecPlayBtn.addEventListener('click', async (e) => {
    e.preventDefault();
    await ensureAudioContext();
    looper.pressPedal();
  });

  loopOverdubBtn.addEventListener('click', async (e) => {
    await ensureAudioContext();
    looper.toggleOverdub();
  });

  loopUndoBtn.addEventListener('click', async (e) => {
    await ensureAudioContext();
    const success = looper.undo();
    if (success) {
      updateLCD('LOOP UNDO', 'LAST LAYER UNDONE');
      loopUndoBtn.disabled = looper.history.length === 0;
    }
  });

  loopClearBtn.addEventListener('click', async (e) => {
    await ensureAudioContext();
    looper.clear();
  });



  if (globalMetroBtn) {
    globalMetroBtn.addEventListener('click', async (e) => {
      await ensureAudioContext();
      const nextActive = !looper.isMetronomeOn;
      looper.setMetronome(nextActive);
      
      updateMetronomeButtonState();
      
      if (!nextActive && looper.state === 'IDLE') {
        updateLCD('SYSTEM READY', null);
      }
    });
  }

  loopSyncCheckbox.addEventListener('change', (e) => {
    looper.setGridSync(e.target.checked);
  });

  loopQuantizeCheckbox.addEventListener('change', (e) => {
    looper.setQuantize(e.target.checked);
  });

  loopBarsSelect.addEventListener('change', (e) => {
    const val = e.target.value;
    looper.setBarCount(val === 'Auto' ? 'Auto' : parseInt(val));
  });

  // 全局 BPM 调节事件绑定
  const globalBpmInput = document.getElementById('global-bpm-input');
  const bpmMinusBtn = document.getElementById('bpm-minus-btn');
  const bpmPlusBtn = document.getElementById('bpm-plus-btn');

  if (globalBpmInput) {
    globalBpmInput.addEventListener('change', (e) => {
      ensureAudioContext();
      let val = parseInt(e.target.value);
      if (isNaN(val)) val = 120;
      updateBPMFromExternal(val);
      updateLCD('TEMPO EDIT', `BPM: ${Math.round(looper.bpm)}`);
    });

    globalBpmInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        globalBpmInput.blur();
      }
    });
  }

  if (bpmMinusBtn) {
    bpmMinusBtn.addEventListener('click', async () => {
      await ensureAudioContext();
      updateBPMFromExternal(looper.bpm - 1);
      updateLCD('TEMPO EDIT', `BPM: ${Math.round(looper.bpm)}`);
    });
  }

  if (bpmPlusBtn) {
    bpmPlusBtn.addEventListener('click', async () => {
      await ensureAudioContext();
      updateBPMFromExternal(looper.bpm + 1);
      updateLCD('TEMPO EDIT', `BPM: ${Math.round(looper.bpm)}`);
    });
  }
}

function syncSlidersFromSynth() {
  attackSlider.value = synth.envSettings.attack;
  decaySlider.value = synth.envSettings.decay;
  sustainSlider.value = synth.envSettings.sustain;
  releaseSlider.value = synth.envSettings.release;
}

// 7. 电脑键盘弹奏支持 (QWERTY Map)
function bindKeyboardEvents() {
  // Key Down
  document.addEventListener('keydown', (e) => {
    // 忽略输入框/系统快捷键
    if (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'SELECT') return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    
    const action = KEY_MAP[e.code];
    if (!action) return;
    
    if (typeof action === 'number') {
      // 触发音符
      pressedComputerKeys[e.code] = action;
      handleNoteOn(action, 0.85);
    } else if (typeof action === 'string' && action.startsWith('drum-')) {
      const padIndex = parseInt(action.split('-')[1]);
      triggerDrumPad(padIndex, 0.85);
    } else if (action === 'octave-down') {
      octDownBtn.click();
    } else if (action === 'octave-up') {
      octUpBtn.click();
    } else if (action === 'sustain') {
      // 踩下延音
      synth.setSustain(true);
      sustainIndicator.classList.add('active');
      sustainIndicator.textContent = 'SUSTAIN ON';
    }
  });

  // Key Up
  document.addEventListener('keyup', (e) => {
    if (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'SELECT') return;
    const action = KEY_MAP[e.code];
    if (!action) return;

    if (typeof action === 'number') {
      const note = pressedComputerKeys[e.code];
      if (note !== undefined) {
        handleNoteOff(note);
        delete pressedComputerKeys[e.code];
      }
    } else if (typeof action === 'string' && action.startsWith('drum-')) {
      const padIndex = parseInt(action.split('-')[1]);
      releaseDrumPadVisual(padIndex);
    } else if (action === 'sustain') {
      // 释放延音
      synth.setSustain(false);
      sustainIndicator.classList.remove('active');
      sustainIndicator.textContent = 'SUSTAIN OFF';
    }
  });
}

// 8. 拟真旋钮拖拽算法 (Drag Knobs)
function initDragKnobs() {
  const knobs = document.querySelectorAll('.knob');
  
  knobs.forEach(knob => {
    // 获取刻度参数
    const min = parseFloat(knob.dataset.min);
    const max = parseFloat(knob.dataset.max);
    const step = parseFloat(knob.dataset.step);
    let value = parseFloat(knob.dataset.value);
    
    // 根据初始数值旋转旋钮到正确角度 (映射 value 到 -135deg ~ +135deg)
    rotateKnobVisuals(knob, value, min, max);
    
    // 初始化时同步参数到合成器
    updateSynthFromKnob(knob.id, value);

    knob.addEventListener('mousedown', (e) => {
      e.preventDefault();
      ensureAudioContext();
      
      const startY = e.clientY;
      const startValue = value;
      // 灵敏度：拖拽 150 像素相当于调整完整范围
      const pixelRange = 150;
      
      const handleMouseMove = (evt) => {
        const deltaY = startY - evt.clientY; // 向上拖拽是正值，增加数值
        const valRange = max - min;
        const deltaVal = (deltaY / pixelRange) * valRange;
        
        let newVal = startValue + deltaVal;
        // 限制在范围中并对齐 step 步长
        newVal = Math.max(min, Math.min(max, newVal));
        newVal = Math.round(newVal / step) * step;
        
        value = newVal;
        knob.dataset.value = value;
        
        // 视觉旋转
        rotateKnobVisuals(knob, value, min, max);
        
        // 触发更新合成器
        updateSynthFromKnob(knob.id, value);
        
        // LCD 实时反馈
        const label = knob.nextElementSibling || knob.parentElement.nextElementSibling;
        const labelText = label ? label.textContent : 'PARAM';
        updateLCD('EDITING...', `${labelText}: ${value.toFixed(step >= 1 ? 0 : 2)}`);
      };
      
      const handleMouseUp = () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        updateLCD('SYSTEM READY', null);
      };
      
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    });

    // 移动端 Touch 触屏拖拽支持
    knob.addEventListener('touchstart', (e) => {
      e.preventDefault();
      ensureAudioContext();
      
      const touch = e.touches[0];
      const startY = touch.clientY;
      const startValue = value;
      const pixelRange = 120;
      
      const handleTouchMove = (evt) => {
        const t = evt.touches[0];
        const deltaY = startY - t.clientY;
        const valRange = max - min;
        const deltaVal = (deltaY / pixelRange) * valRange;
        
        let newVal = startValue + deltaVal;
        newVal = Math.max(min, Math.min(max, newVal));
        newVal = Math.round(newVal / step) * step;
        
        value = newVal;
        knob.dataset.value = value;
        
        rotateKnobVisuals(knob, value, min, max);
        updateSynthFromKnob(knob.id, value);
        
        const label = knob.nextElementSibling || knob.parentElement.nextElementSibling;
        const labelText = label ? label.textContent : 'PARAM';
        updateLCD('EDITING...', `${labelText}: ${value.toFixed(step >= 1 ? 0 : 2)}`);
      };
      
      const handleTouchEnd = () => {
        document.removeEventListener('touchmove', handleTouchMove);
        document.removeEventListener('touchend', handleTouchEnd);
        updateLCD('SYSTEM READY', null);
      };
      
      document.addEventListener('touchmove', handleTouchMove);
      document.addEventListener('touchend', handleTouchEnd);
    }, { passive: false });
  });
}

function rotateKnobVisuals(knob, value, min, max) {
  const percent = (value - min) / (max - min);
  // -135度(极小值) 到 +135度(极大值)
  const angle = percent * 270 - 135;
  knob.style.transform = `rotate(${angle}deg)`;
}

function updateSynthFromKnob(knobId, val) {
  switch (knobId) {
    case 'knob-cutoff':
      synth.updateFilter('cutoff', val);
      break;
    case 'knob-resonance':
      synth.updateFilter('Q', val);
      break;
    case 'knob-delay-time':
      synth.updateEffects('delayTime', val);
      break;
    case 'knob-delay-wet':
      synth.updateEffects('delayWet', val);
      break;
    case 'knob-reverb-wet':
      synth.updateEffects('reverbWet', val);
      break;
    case 'knob-distortion':
      synth.updateEffects('distortion', val);
      break;
    // --- Looper Knobs ---
    case 'knob-loop-bpm':
      if (looper) {
        looper.setBPM(val);
        const globalBpmInput = document.getElementById('global-bpm-input');
        if (globalBpmInput) {
          globalBpmInput.value = Math.round(val);
        }
      }
      break;
    case 'knob-loop-vol':
      if (looper) {
        looper.setVolume(val);
      }
      break;
  }
}

// 9. 弯音轮与调制轮拖动控制 (Wheels)
function initWheels() {
  const pbWheel = document.getElementById('pitch-bend-wheel');
  const modWheel = document.getElementById('mod-wheel');
  
  // 弯音轮拖拽 (带松手回弹弹簧)
  pbWheel.addEventListener('mousedown', (e) => {
    e.preventDefault();
    ensureAudioContext();
    const startY = e.clientY;
    const dragRange = 50; // 拖动像素范围
    
    const handleMouseMove = (evt) => {
      let deltaY = startY - evt.clientY; // 往上拉音高升高
      deltaY = Math.max(-dragRange, Math.min(dragRange, deltaY));
      
      const bendVal = deltaY / dragRange; // -1.0 到 1.0
      
      // 视觉位移与压缩
      pbWheel.style.transform = `translateY(${-deltaY * 0.3}px) scaleY(${1 - Math.abs(bendVal) * 0.1})`;
      
      synth.setPitchBend(bendVal);
      updateLCD('PITCH BEND', `BEND: ${(bendVal * 100).toFixed(0)}%`);
    };
    
    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      
      // 弹簧回弹动画：返回中心 0
      pbWheel.style.transition = 'transform 0.15s cubic-bezier(0.175, 0.885, 0.32, 1.275)';
      pbWheel.style.transform = 'translateY(0) scaleY(1)';
      
      synth.setPitchBend(0);
      updateLCD('SYSTEM READY', null);
      
      setTimeout(() => {
        pbWheel.style.transition = 'none';
      }, 150);
    };
    
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  });

  // 调制轮拖拽 (松手不回弹)
  let currentModOffset = 0;
  modWheel.addEventListener('mousedown', (e) => {
    e.preventDefault();
    ensureAudioContext();
    const startY = e.clientY;
    const startOffset = currentModOffset;
    const dragRange = 50; // 拖动像素范围
    
    const handleMouseMove = (evt) => {
      const deltaY = startY - evt.clientY;
      let newOffset = startOffset + deltaY;
      newOffset = Math.max(0, Math.min(dragRange, newOffset));
      
      currentModOffset = newOffset;
      const modVal = currentModOffset / dragRange; // 0.0 到 1.0
      
      modWheel.style.transform = `translateY(${-currentModOffset * 0.3}px)`;
      
      synth.setModulation(modVal);
      updateLCD('MODULATION', `MOD WHEEL: ${(modVal * 100).toFixed(0)}%`);
    };
    
    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
    
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  });

  // 移动端 Touch 触屏控制轮支持
  pbWheel.addEventListener('touchstart', (e) => {
    e.preventDefault();
    ensureAudioContext();
    const touch = e.touches[0];
    const startY = touch.clientY;
    const dragRange = 40;
    
    const handleTouchMove = (evt) => {
      const t = evt.touches[0];
      let deltaY = startY - t.clientY;
      deltaY = Math.max(-dragRange, Math.min(dragRange, deltaY));
      const bendVal = deltaY / dragRange;
      
      pbWheel.style.transform = `translateY(${-deltaY * 0.3}px) scaleY(${1 - Math.abs(bendVal) * 0.1})`;
      synth.setPitchBend(bendVal);
      updateLCD('PITCH BEND', `BEND: ${(bendVal * 100).toFixed(0)}%`);
    };
    
    const handleTouchEnd = () => {
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('touchend', handleTouchEnd);
      
      pbWheel.style.transition = 'transform 0.15s cubic-bezier(0.175, 0.885, 0.32, 1.275)';
      pbWheel.style.transform = 'translateY(0) scaleY(1)';
      synth.setPitchBend(0);
      updateLCD('SYSTEM READY', null);
      
      setTimeout(() => {
        pbWheel.style.transition = 'none';
      }, 150);
    };
    
    document.addEventListener('touchmove', handleTouchMove);
    document.addEventListener('touchend', handleTouchEnd);
  }, { passive: false });

  modWheel.addEventListener('touchstart', (e) => {
    e.preventDefault();
    ensureAudioContext();
    const touch = e.touches[0];
    const startY = touch.clientY;
    const startOffset = currentModOffset;
    const dragRange = 40;
    
    const handleTouchMove = (evt) => {
      const t = evt.touches[0];
      const deltaY = startY - t.clientY;
      let newOffset = startOffset + deltaY;
      newOffset = Math.max(0, Math.min(dragRange, newOffset));
      
      currentModOffset = newOffset;
      const modVal = currentModOffset / dragRange;
      
      modWheel.style.transform = `translateY(${-currentModOffset * 0.3}px)`;
      synth.setModulation(modVal);
      updateLCD('MODULATION', `MOD WHEEL: ${(modVal * 100).toFixed(0)}%`);
    };
    
    const handleTouchEnd = () => {
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('touchend', handleTouchEnd);
    };
    
    document.addEventListener('touchmove', handleTouchMove);
    document.addEventListener('touchend', handleTouchEnd);
  }, { passive: false });
}

// MIDI 鼓垫映射音符 (General MIDI 鼓映射表)
const MIDI_DRUM_MAP = {
  35: 0, 36: 0, // Bass Drum (Kick)
  38: 1, 40: 1, // Snare Drum (Snare)
  42: 2, 44: 2, // Closed Hat (C-Hat)
  46: 3,        // Open Hat (O-Hat)
  39: 4, 37: 4, // Clap (Clap)
  45: 5, 47: 5, 48: 5, 50: 5, // Toms (Tom)
  56: 6,        // Cowbell (Cowbell)
  49: 7, 51: 7  // Crash Cymbal (Crash)
};

// 10. Web MIDI 设备连接管理
function initMidi() {
  midi = new MidiAccessManager({
    onNoteOn: (note, velocity, channel) => {
      if (channel === 9) { // MIDI channel 10 is standard drum channel (0-indexed 9)
        const padIndex = MIDI_DRUM_MAP[note];
        if (padIndex !== undefined) {
          triggerDrumPad(padIndex, velocity);
        }
      } else {
        // 映射物理键盘按键到当前八度范围发声 (MIDI输入本身带有绝对高度，无需累加 octaveOffset)
        handleNoteOn(note, velocity, true);
      }
    },
    onNoteOff: (note, channel) => {
      if (channel === 9) {
        const padIndex = MIDI_DRUM_MAP[note];
        if (padIndex !== undefined) {
          releaseDrumPadVisual(padIndex);
        }
      } else {
        handleNoteOff(note);
      }
    },
    onPitchBend: (value) => {
      synth.setPitchBend(value);
      // 联动弯音轮 UI
      const pbWheel = document.getElementById('pitch-bend-wheel');
      pbWheel.style.transform = `translateY(${-value * 15}px)`;
      updateLCD('MIDI BEND', `BEND: ${(value * 100).toFixed(0)}%`);
    },
    onModulation: (value) => {
      synth.setModulation(value);
      // 联动调制轮 UI
      const modWheel = document.getElementById('mod-wheel');
      modWheel.style.transform = `translateY(${-value * 15}px)`;
      updateLCD('MIDI MODULATION', `MOD: ${(value * 100).toFixed(0)}%`);
    },
    onSustain: (active) => {
      synth.setSustain(active);
      if (active) {
        sustainIndicator.classList.add('active');
        sustainIndicator.textContent = 'SUSTAIN ON';
      } else {
        sustainIndicator.classList.remove('active');
        sustainIndicator.textContent = 'SUSTAIN OFF';
      }
    },
    onStateChange: (msg, isActive, deviceName) => {
      lcdMidiIndicator.textContent = isActive ? `MIDI: ON` : `MIDI: OFF`;
      lcdMidiIndicator.style.color = isActive ? '#00ffd2' : '#555';
      if (isActive) {
        updateLCD(msg, `DEVICE: ${deviceName}`);
      } else {
        updateLCD(msg, null);
      }
    }
  });

  // 尝试连接 MIDI 接口
  midi.requestAccess();
}

function initLooperCallbacks() {
  const pedalBtn = document.getElementById('pedal-rec-play-btn');
  const pedalStatusText = document.getElementById('pedal-status-text');
  const overdubBtn = document.getElementById('loop-overdub-btn');
  const undoBtn = document.getElementById('loop-undo-btn');
  const loopClearBtnEl = document.getElementById('loop-clear-btn');
  
  looper.onPlayheadUpdate = (ratio, beat) => {
    if (visuals) {
      visuals.playheadRatio = ratio;
      visuals.currentBeat = beat;
    }
  };

  looper.onMetronomeTick = (isDownbeat, beatIndex) => {
    // 1. 触发 Canvas 视觉闪烁
    if (visuals) {
      visuals.triggerBeatFlash(isDownbeat);
    }
    
    // 2. 只有在节拍器开启时，才触发实体按键与 LCD 屏幕的物理闪烁与状态更新
    if (looper.isMetronomeOn) {
      const globalMetroBtn = document.getElementById('global-metro-btn');
      const flashClass = isDownbeat ? 'metro-flash-down' : 'metro-flash-up';
      
      if (globalMetroBtn) {
        globalMetroBtn.classList.add(flashClass);
        setTimeout(() => {
          globalMetroBtn.classList.remove(flashClass);
        }, 100);
      }
      
      // 3. LCD 液晶屏闪烁与节拍块状态反馈
      const beatInBar = (beatIndex % looper.beatsPerBar) + 1;
      let stateText = 'LOOP';
      if (looper.state === 'RECORDING') stateText = 'REC';
      else if (looper.state === 'OVERDUB') stateText = 'DUB';
      else if (looper.state === 'PLAYING') stateText = 'PLAY';
      else if (looper.state === 'IDLE') stateText = 'METRO';
      
      let beatBlocks = '';
      for (let i = 1; i <= looper.beatsPerBar; i++) {
        if (i === beatInBar) {
          beatBlocks += '■';
        } else {
          beatBlocks += '·';
        }
      }
      
      const lcdStatus = document.getElementById('lcd-status');
      if (lcdStatus && (!visuals || visuals.mode === 'looper' || looper.state !== 'IDLE')) {
        lcdStatus.textContent = `${stateText} [${beatBlocks}]`;
      }
      
      const lcdScreen = document.getElementById('main-lcd');
      if (lcdScreen) {
        lcdScreen.classList.add('flash');
        setTimeout(() => {
          lcdScreen.classList.remove('flash');
        }, 100);
      }
    }
  };
  
  looper.onStateChange = (state) => {
    pedalBtn.classList.remove('recording', 'playing', 'overdubbing');
    overdubBtn.classList.remove('active');
    
    // 始终确保节拍器按钮视觉状态正确 (特别是 Looper reset 时)
    updateMetronomeButtonState();
    
    if (state === 'IDLE') {
      pedalBtn.classList.remove('recording', 'playing', 'overdubbing');
      pedalStatusText.textContent = 'TAP TO REC';
      overdubBtn.disabled = true;
      undoBtn.disabled = true;
      if (loopClearBtnEl) loopClearBtnEl.disabled = true;
      updateLCD('LOOPER IDLE', 'LOOP CLEARED');
    } 
    else if (state === 'RECORDING') {
      pedalBtn.classList.add('recording');
      pedalStatusText.textContent = 'RECORDING';
      overdubBtn.disabled = true;
      undoBtn.disabled = true;
      if (loopClearBtnEl) loopClearBtnEl.disabled = false;
      updateLCD('LOOP RECORD', 'RECORDING LIVE...');
    } 
    else if (state === 'PLAYING') {
      pedalBtn.classList.add('playing');
      pedalStatusText.textContent = 'PLAYING';
      overdubBtn.disabled = false;
      undoBtn.disabled = looper.history.length === 0;
      if (loopClearBtnEl) loopClearBtnEl.disabled = false;
      updateLCD('LOOP PLAY', 'PLAYING LOOP');
    } 
    else if (state === 'OVERDUB') {
      pedalBtn.classList.add('overdubbing');
      overdubBtn.classList.add('active');
      pedalStatusText.textContent = 'OVERDUB';
      overdubBtn.disabled = false;
      undoBtn.disabled = looper.history.length === 0;
      if (loopClearBtnEl) loopClearBtnEl.disabled = false;
      updateLCD('LOOP OVERDUB', 'OVERDUBBING...');
    }
  };
}

function updateMetronomeButtonState() {
  const isOn = looper.isMetronomeOn;
  const globalMetroBtn = document.getElementById('global-metro-btn');
  
  if (globalMetroBtn) {
    if (isOn) {
      globalMetroBtn.classList.add('active');
      globalMetroBtn.textContent = 'METRONOME ON';
    } else {
      globalMetroBtn.classList.remove('active');
      globalMetroBtn.textContent = 'METRONOME OFF';
    }
  }
}

function updateBPMFromExternal(bpm) {
  bpm = Math.max(40, Math.min(240, bpm));
  looper.setBPM(bpm);
  
  // 1. 同步输入框数值
  const globalBpmInput = document.getElementById('global-bpm-input');
  if (globalBpmInput) {
    globalBpmInput.value = Math.round(bpm);
  }
  
  // 2. 同步 Looper BPM 旋钮角度与数据集数值
  const bpmKnob = document.getElementById('knob-loop-bpm');
  if (bpmKnob) {
    bpmKnob.dataset.value = bpm;
    const min = parseFloat(bpmKnob.dataset.min) || 40;
    const max = parseFloat(bpmKnob.dataset.max) || 240;
    rotateKnobVisuals(bpmKnob, bpm, min, max);
  }
}

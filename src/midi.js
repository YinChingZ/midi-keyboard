/* ==========================================================================
   Web MIDI API 外部设备接收管理模块 - midi.js
   ========================================================================== */

export class MidiAccessManager {
  constructor(callbacks = {}) {
    // 回调钩子，由主逻辑 main.js 传入以衔接合成器引擎和 UI
    this.onNoteOn = callbacks.onNoteOn || (() => {});
    this.onNoteOff = callbacks.onNoteOff || (() => {});
    this.onPitchBend = callbacks.onPitchBend || (() => {});
    this.onModulation = callbacks.onModulation || (() => {});
    this.onSustain = callbacks.onSustain || (() => {});
    this.onStateChange = callbacks.onStateChange || (() => {});
    
    this.midiAccess = null;
    this.isMidiActive = false;
    this.activeDevices = [];
  }

  /**
   * 请求浏览器 MIDI 设备接入权限
   */
  async requestAccess() {
    if (!navigator.requestMIDIAccess) {
      this.onStateChange('浏览器不支持 MIDI API', false, '');
      return false;
    }

    try {
      this.midiAccess = await navigator.requestMIDIAccess();
      this.isMidiActive = true;
      
      // 监听物理 MIDI 设备的插拔事件
      this.midiAccess.onstatechange = (e) => this.handleStateChange(e);
      
      // 初始化绑定已有 MIDI 输入端口
      this.bindInputs();
      
      this.updateDeviceList();
      return true;
    } catch (error) {
      console.warn('MIDI 权限请求失败:', error);
      this.onStateChange('MIDI 权限被拒绝', false, '');
      return false;
    }
  }

  /**
   * 绑定所有检测到的输入端口
   */
  bindInputs() {
    if (!this.midiAccess) return;

    const inputs = this.midiAccess.inputs.values();
    for (let input = inputs.next(); input && !input.done; input = inputs.next()) {
      // 避免重复监听
      input.value.onmidimessage = (message) => this.parseMidiMessage(message);
    }
  }

  /**
   * 物理设备插拔状态变更处理
   */
  handleStateChange(event) {
    const port = event.port;
    if (port.type === 'input') {
      if (port.state === 'connected') {
        port.onmidimessage = (message) => this.parseMidiMessage(message);
      }
      this.updateDeviceList();
    }
  }

  /**
   * 统计并更新当前在线的 MIDI 设备信息
   */
  updateDeviceList() {
    if (!this.midiAccess) return;

    this.activeDevices = [];
    const inputs = this.midiAccess.inputs.values();
    for (let input = inputs.next(); input && !input.done; input = inputs.next()) {
      if (input.value.state === 'connected') {
        this.activeDevices.push(input.value.name);
      }
    }

    if (this.activeDevices.length > 0) {
      const mainDevice = this.activeDevices[0];
      const countInfo = this.activeDevices.length > 1 ? ` (+${this.activeDevices.length - 1})` : '';
      this.onStateChange('MIDI 设备已就绪', true, `${mainDevice}${countInfo}`);
    } else {
      this.onStateChange('等待 MIDI 连接...', false, '无设备');
    }
  }

  /**
   * 解析接收到的原始 MIDI 二进制报文
   * 标准 MIDI 信息格式: [StatusByte, DataByte1, DataByte2]
   */
  parseMidiMessage(message) {
    const data = message.data;
    if (data.length < 1) return;

    const status = data[0];
    const command = status & 0xf0; // 掩码过滤高 4 位获取命令类型 (NoteOn, CC 等)
    const channel = status & 0x0f; // 掩码过滤低 4 位获取 MIDI 通道 (0-15)

    if (data.length < 2) return;
    const note = data[1];
    
    // 力度或 CC 控制参数值
    const value = data.length > 2 ? data[2] : 0;

    switch (command) {
      // 1. Note On (按下琴键)
      case 0x90:
        if (value > 0) {
          // 力度归一化 (0~127 -> 0~1)
          const normVelocity = value / 127;
          this.onNoteOn(note, normVelocity, channel);
        } else {
          // 在 MIDI 协议中，力度为 0 的 Note On 报文代表 Note Off (抬起)
          this.onNoteOff(note, channel);
        }
        break;

      // 2. Note Off (抬起琴键)
      case 0x80:
        this.onNoteOff(note, channel);
        break;

      // 3. Control Change (控制器变更, CC)
      case 0xb0:
        this.handleControlChange(note, value);
        break;

      // 4. Pitch Bend (弯音轮变化)
      case 0xe0:
        // 弯音轮值由两个字节构成：Value = (MSB << 7) + LSB
        // 范围 0 ~ 16383，中心点（无弯音）为 8192
        const rawPitch = (value << 7) + note; // 注意在此指令中 note 代表 LSB，value 代表 MSB
        const normPitch = (rawPitch - 8192) / 8192; // 归一化为 -1.0 到 1.0 范围
        this.onPitchBend(normPitch);
        break;
      
      default:
        // 忽略其它不常用 MIDI 信息
        break;
    }
  }

  /**
   * 处理 MIDI 常用 CC 控制器事件 (踏板、调制轮)
   */
  handleControlChange(ccNumber, value) {
    switch (ccNumber) {
      // CC 1: Modulation Wheel (调制轮)
      case 1:
        const normMod = value / 127;
        this.onModulation(normMod);
        break;

      // CC 64: Sustain Pedal (延音踏板)
      case 64:
        // 大于或等于 64 为踩下踩板，小于 64 为释放
        const isSustainActive = value >= 64;
        this.onSustain(isSustainActive);
        break;

      default:
        // 其它通道控制暂不消费
        break;
    }
  }
}

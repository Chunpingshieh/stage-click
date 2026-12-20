// A tiny client for a free public MQTT broker (a message server) over WebSocket.
// The band uses it only to pass link codes between phones when there is internet.
// MQTT 3.1.1, QoS 0: connect, subscribe to one topic, publish text, keep alive.

export const BROKER = "wss://broker.emqx.io:8084/mqtt";

const enc = new TextEncoder(), dec = new TextDecoder();
const str = (s) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
function packet(type, body) {
  const len = [];
  let n = body.length;
  do { let d = n & 127; n >>= 7; if (n) d |= 128; len.push(d); } while (n);
  return new Uint8Array([type, ...len, ...body]);
}

// onMessage(text) gets every message on the topic, also the ones this phone sent.
// onState(connected) runs when the link to the broker opens or closes.
export class Relay {
  constructor(topic, onMessage, onState = () => {}, broker = BROKER) {
    this.topic = topic; this.onMessage = onMessage; this.onState = onState; this.broker = broker;
    this.ws = null; this.ready = false; this.closed = false;
    this.connect();
  }

  connect() {
    if (this.closed) return;
    const ws = new WebSocket(this.broker, "mqtt");
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    let buf = new Uint8Array(0);
    ws.onopen = () => {
      const id = "sc" + Math.random().toString(36).slice(2, 12);
      ws.send(packet(0x10, [...str("MQTT"), 4, 0x02, 0, 60, ...str(id)]));
    };
    ws.onmessage = (e) => {
      const add = new Uint8Array(e.data), all = new Uint8Array(buf.length + add.length);
      all.set(buf); all.set(add, buf.length); buf = all;
      for (;;) {                                  // read every whole packet in the buffer
        let len = 0, mul = 1, i = 1;
        for (;;) {
          if (i >= buf.length) return;
          const d = buf[i++]; len += (d & 127) * mul; mul *= 128;
          if (!(d & 128)) break;
        }
        if (buf.length < i + len) return;
        this.onPacket(buf[0] >> 4, buf.subarray(i, i + len));
        buf = buf.slice(i + len);
      }
    };
    ws.onclose = () => {
      clearInterval(this.ping);
      if (this.ready) { this.ready = false; this.onState(false); }
      if (this.ws === ws) setTimeout(() => this.connect(), 3000);   // try again: the internet may come back
    };
    ws.onerror = () => {};
  }

  onPacket(type, body) {
    if (type === 2) {                             // CONNACK
      if (body[1] !== 0) return this.ws.close();
      this.ws.send(packet(0x82, [0, 1, ...str(this.topic), 0]));
      this.ping = setInterval(() => this.ws.send(new Uint8Array([0xc0, 0])), 30000);
    } else if (type === 9) {                      // SUBACK
      this.ready = true; this.onState(true);
    } else if (type === 3) {                      // PUBLISH (QoS 0: topic, then the message)
      const tlen = (body[0] << 8) | body[1];
      this.onMessage(dec.decode(body.subarray(2 + tlen)));
    }
  }

  send(text) {
    if (!this.ready) return false;
    this.ws.send(packet(0x30, [...str(this.topic), ...enc.encode(text)]));
    return true;
  }

  close() {
    this.closed = true; this.ready = false;
    clearInterval(this.ping);
    if (this.ws) { const ws = this.ws; this.ws = null; ws.close(); }
  }
}

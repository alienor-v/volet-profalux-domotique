// Découverte mDNS standard (_hap._tcp.local) de la passerelle VELUX ACTIVE sur le Wi-Fi local
import dgram from 'node:dgram';

const MDNS_ADDR = '224.0.0.251';
const MDNS_PORT = 5353;

function encodeName(name) {
  const parts = name.split('.');
  const bufs = [];
  for (const p of parts) {
    const b = Buffer.from(p, 'utf8');
    bufs.push(Buffer.from([b.length]), b);
  }
  bufs.push(Buffer.from([0]));
  return Buffer.concat(bufs);
}

function buildPtrQuery(serviceName) {
  const header = Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  const qname = encodeName(serviceName);
  const qtypeClass = Buffer.from([0x00, 0x0c, 0x00, 0x01]); // PTR, IN
  return Buffer.concat([header, qname, qtypeClass]);
}

function readName(buf, offset) {
  const labels = [];
  let jumped = false;
  let origOffset = offset;
  let guard = 0;
  while (offset < buf.length && guard++ < 64) {
    const len = buf[offset];
    if (len === 0) {
      offset += 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      const ptr = ((len & 0x3f) << 8) | buf[offset + 1];
      if (!jumped) origOffset = offset + 2;
      offset = ptr;
      jumped = true;
    } else {
      offset += 1;
      labels.push(buf.slice(offset, offset + len).toString('utf8'));
      offset += len;
    }
  }
  return { name: labels.join('.'), nextOffset: jumped ? origOffset : offset };
}

const found = new Map();
const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

socket.on('message', (msg, rinfo) => {
  try {
    if (msg.length < 12) return;
    const qdcount = msg.readUInt16BE(4);
    const ancount = msg.readUInt16BE(6);
    const nscount = msg.readUInt16BE(8);
    const arcount = msg.readUInt16BE(10);
    let offset = 12;

    for (let i = 0; i < qdcount; i++) {
      const r = readName(msg, offset);
      offset = r.nextOffset + 4;
    }

    const total = ancount + nscount + arcount;
    const key = rinfo.address;
    if (!found.has(key)) found.set(key, { ip: rinfo.address, names: new Set(), port: null, txt: {} });
    const entry = found.get(key);

    for (let i = 0; i < total && offset + 10 <= msg.length; i++) {
      const r = readName(msg, offset);
      offset = r.nextOffset;
      const type = msg.readUInt16BE(offset);
      const rdlen = msg.readUInt16BE(offset + 8);
      offset += 10;
      if (offset + rdlen > msg.length) break;

      if (type === 12) { // PTR
        const ptr = readName(msg, offset);
        entry.names.add(ptr.name);
      } else if (type === 33 && rdlen >= 6) { // SRV
        entry.port = msg.readUInt16BE(offset + 4);
        const target = readName(msg, offset + 6);
        entry.names.add(target.name);
      } else if (type === 16) { // TXT
        let p = offset;
        const end = offset + rdlen;
        while (p < end) {
          const l = msg[p++];
          if (l > 0 && p + l <= end) {
            const kv = msg.slice(p, p + l).toString('utf8');
            const eq = kv.indexOf('=');
            if (eq > 0) entry.txt[kv.slice(0, eq)] = kv.slice(eq + 1);
          }
          p += l;
        }
      }
      offset += rdlen;
    }
  } catch { /* ignore malformed packet */ }
});

socket.bind(0, () => {
  try { socket.addMembership(MDNS_ADDR); } catch { /* ok */ }
  const q1 = buildPtrQuery('_hap._tcp.local');
  socket.send(q1, MDNS_PORT, MDNS_ADDR);
  setTimeout(() => socket.send(q1, MDNS_PORT, MDNS_ADDR), 800);
});

setTimeout(() => {
  socket.close();
  const list = Array.from(found.values()).map((e) => ({
    ip: e.ip,
    port: e.port,
    names: Array.from(e.names),
    txt: e.txt,
  }));
  console.log(JSON.stringify(list, null, 2));
}, 3200);

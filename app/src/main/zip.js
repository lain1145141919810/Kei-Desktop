"use strict";
// Just enough ZIP for Kei's packages and work bundles: stored or deflated entries, no encryption, no ZIP64.
// Reading is strict: names must be plain relative paths, no links, and sizes are bounded before anything is inflated.
const zlib = require("node:zlib");

const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
const NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}(\/[A-Za-z0-9][A-Za-z0-9._ -]{0,100}){0,6}\/?$/;

function readZip(buffer, { maxEntries = 600, maxTotal = 600 * 1024 * 1024 } = {}) {
    const b = Buffer.from(buffer);
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw fail("zip_invalid", "not a zip file");
    const count = b.readUInt16LE(eocd + 10), size = b.readUInt32LE(eocd + 12), offset = b.readUInt32LE(eocd + 16);
    if (count === 0xffff || offset === 0xffffffff) throw fail("zip_invalid", "ZIP64 is not supported");
    if (count > maxEntries) throw fail("zip_too_large", "too many files");
    if (offset + size > b.length) throw fail("zip_invalid", "broken directory");
    const out = [];
    let p = offset, total = 0;
    for (let n = 0; n < count; n++) {
        if (b.readUInt32LE(p) !== 0x02014b50) throw fail("zip_invalid", "broken entry");
        const flags = b.readUInt16LE(p + 8), method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20), usize = b.readUInt32LE(p + 24);
        const nlen = b.readUInt16LE(p + 28), xlen = b.readUInt16LE(p + 30), clen = b.readUInt16LE(p + 32), attrs = b.readUInt32LE(p + 38), local = b.readUInt32LE(p + 42);
        const name = b.toString("utf8", p + 46, p + 46 + nlen).replace(/\\/g, "/");
        p += 46 + nlen + xlen + clen;
        if (flags & 1) throw fail("zip_invalid", "encrypted entries are not supported");
        if (((attrs >>> 16) & 0o170000) === 0o120000) throw fail("zip_invalid", `link in the zip: ${name}`);
        if (!NAME.test(name) || name.split("/").some(s => s === ".." || s === ".")) throw fail("zip_invalid", `bad name: ${name.slice(0, 80)}`);
        if (name.endsWith("/")) continue;
        if (![0, 8].includes(method)) throw fail("zip_invalid", `compression ${method} is not supported`);
        total += usize;
        if (total > maxTotal) throw fail("zip_too_large", "too large when unpacked");
        if (b.readUInt32LE(local) !== 0x04034b50) throw fail("zip_invalid", "broken entry");
        const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
        const raw = b.subarray(start, start + csize);
        const data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw, { maxOutputLength: usize + 1 });
        if (data.length !== usize) throw fail("zip_invalid", `size mismatch: ${name}`);
        if (crc32(data) !== b.readUInt32LE(p - (46 + nlen + xlen + clen) + 16)) throw fail("zip_invalid", `checksum: ${name}`);
        out.push({ name, data });
    }
    return out;
}

function crc32(data) {
    if (zlib.crc32) return zlib.crc32(data);
    let c, crc = 0xffffffff;
    for (let i = 0; i < data.length; i++) { c = (crc ^ data[i]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
    return (crc ^ 0xffffffff) >>> 0;
}

function writeZip(entries) {
    const locals = [], central = [];
    let offset = 0;
    for (const { name, data } of entries) {
        const nameBuf = Buffer.from(name, "utf8"), raw = Buffer.from(data), packed = zlib.deflateRawSync(raw, { level: 6 });
        const useDeflate = packed.length < raw.length, body = useDeflate ? packed : raw, crc = crc32(raw);
        const head = Buffer.alloc(30);
        head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(useDeflate ? 8 : 0, 8);
        head.writeUInt32LE(crc, 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(nameBuf.length, 26);
        locals.push(head, nameBuf, body);
        const dir = Buffer.alloc(46);
        dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(useDeflate ? 8 : 0, 10);
        dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(nameBuf.length, 28);
        dir.writeUInt32LE((0o100644 << 16) >>> 0, 38); dir.writeUInt32LE(offset, 42);
        central.push(dir, nameBuf);
        offset += 30 + nameBuf.length + body.length;
    }
    const dirSize = central.reduce((a, b) => a + b.length, 0), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dirSize, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...central, end]);
}

module.exports = { readZip, writeZip, crc32 };

'use strict'

const nbt = require('prismarine-nbt')
const UUID = require('uuid-1345')
const zlib = require('zlib')
const [readVarInt, writeVarInt, sizeOfVarInt] = require('protodef').types.varint
const PartialReadError = require('protodef').utils.PartialReadError

module.exports = {
  varlong: [readVarLong, writeVarLong, sizeOfVarLong],
  UUID: [readUUID, writeUUID, 16],
  compressedNbt: [readCompressedNbt, writeCompressedNbt, sizeOfCompressedNbt],
  restBuffer: [readRestBuffer, writeRestBuffer, sizeOfRestBuffer],
  entityMetadataLoop: [readEntityMetadata, writeEntityMetadata, sizeOfEntityMetadata],
  topBitSetTerminatedArray: [readTopBitSetTerminatedArray, writeTopBitSetTerminatedArray, sizeOfTopBitSetTerminatedArray],
  lpvec3: [readLpVec3, writeLpVec3, sizeOfLpVec3]
}
const LP_ABS_MAX = 1.7179869183e10
const LP_ABS_MIN = 3.051944088384301e-5

function readVarLong (buffer, offset) {
  return readVarInt(buffer, offset)
}

function writeVarLong (value, buffer, offset) {
  return writeVarInt(value, buffer, offset)
}

function sizeOfVarLong (value) {
  return sizeOfVarInt(value)
}

function readUUID (buffer, offset) {
  if (offset + 16 > buffer.length) { throw new PartialReadError() }
  return {
    value: UUID.stringify(buffer.slice(offset, 16 + offset)),
    size: 16
  }
}

function writeUUID (value, buffer, offset) {
  const buf = value.length === 32 ? Buffer.from(value, 'hex') : UUID.parse(value)
  buf.copy(buffer, offset)
  return offset + 16
}

function sizeOfNbt (value, { tagType } = { tagType: 'nbt' }) {
  return nbt.proto.sizeOf(value, tagType)
}

// Length-prefixed compressed NBT, see differences: http://wiki.vg/index.php?title=Slot_Data&diff=6056&oldid=4753
function readCompressedNbt (buffer, offset) {
  if (offset + 2 > buffer.length) { throw new PartialReadError() }
  const length = buffer.readInt16BE(offset)
  if (length === -1) return { size: 2 }
  if (offset + 2 + length > buffer.length) { throw new PartialReadError() }

  const compressedNbt = buffer.slice(offset + 2, offset + 2 + length)

  const nbtBuffer = zlib.gunzipSync(compressedNbt) // TODO: async

  const results = nbt.proto.read(nbtBuffer, 0, 'nbt')
  return {
    size: length + 2,
    value: results.value
  }
}

function writeCompressedNbt (value, buffer, offset) {
  if (value === undefined) {
    buffer.writeInt16BE(-1, offset)
    return offset + 2
  }
  const nbtBuffer = Buffer.alloc(sizeOfNbt(value))
  nbt.proto.write(value, nbtBuffer, 0, 'nbt')

  const compressedNbt = zlib.gzipSync(nbtBuffer) // TODO: async
  compressedNbt.writeUInt8(0, 9) // clear the OS field to match MC

  buffer.writeInt16BE(compressedNbt.length, offset)
  compressedNbt.copy(buffer, offset + 2)
  return offset + 2 + compressedNbt.length
}

function sizeOfCompressedNbt (value) {
  if (value === undefined) { return 2 }

  const nbtBuffer = Buffer.alloc(sizeOfNbt(value, { tagType: 'nbt' }))
  nbt.proto.write(value, nbtBuffer, 0, 'nbt')

  const compressedNbt = zlib.gzipSync(nbtBuffer) // TODO: async

  return 2 + compressedNbt.length
}

function readRestBuffer (buffer, offset) {
  return {
    value: buffer.slice(offset),
    size: buffer.length - offset
  }
}

function writeRestBuffer (value, buffer, offset) {
  value.copy(buffer, offset)
  return offset + value.length
}

function sizeOfRestBuffer (value) {
  return value.length
}

function readEntityMetadata (buffer, offset, { type, endVal }) {
  let cursor = offset
  const metadata = []
  let item
  while (true) {
    if (offset + 1 > buffer.length) { throw new PartialReadError() }
    item = buffer.readUInt8(cursor)
    if (item === endVal) {
      return {
        value: metadata,
        size: cursor + 1 - offset
      }
    }
    const results = this.read(buffer, cursor, type, {})
    metadata.push(results.value)
    cursor += results.size
  }
}

function writeEntityMetadata (value, buffer, offset, { type, endVal }) {
  const self = this
  value.forEach(function (item) {
    offset = self.write(item, buffer, offset, type, {})
  })
  buffer.writeUInt8(endVal, offset)
  return offset + 1
}

function sizeOfEntityMetadata (value, { type }) {
  let size = 1
  for (let i = 0; i < value.length; ++i) {
    size += this.sizeOf(value[i], type, {})
  }
  return size
}

function readTopBitSetTerminatedArray (buffer, offset, { type }) {
  let cursor = offset
  const values = []
  let item
  while (true) {
    if (offset + 1 > buffer.length) { throw new PartialReadError() }
    item = buffer.readUInt8(cursor)
    buffer[cursor] = buffer[cursor] & 127 // removes top bit
    const results = this.read(buffer, cursor, type, {})
    values.push(results.value)
    cursor += results.size
    if ((item & 128) === 0) { // check if top bit is set, if not last value
      return {
        value: values,
        size: cursor - offset
      }
    }
  }
}

function writeTopBitSetTerminatedArray (value, buffer, offset, { type }) {
  const self = this
  let prevOffset = offset
  value.forEach(function (item, i) {
    prevOffset = offset
    offset = self.write(item, buffer, offset, type, {})
    buffer[prevOffset] = i !== value.length - 1 ? (buffer[prevOffset] | 128) : buffer[prevOffset] // set top bit for all values but last
  })
  return offset
}

function sizeOfTopBitSetTerminatedArray (value, { type }) {
  let size = 0
  for (let i = 0; i < value.length; ++i) {
    size += this.sizeOf(value[i], type, {})
  }
  return size
}

function readLpVec3 (buffer, offset) {
  if (offset + 1 > buffer.length) throw new PartialReadError()
  const first = buffer.readUInt8(offset)
  if (first === 0) {
    return { value: { x: 0, y: 0, z: 0 }, size: 1 }
  }
  if (offset + 6 > buffer.length) throw new PartialReadError()
  const second = buffer.readUInt8(offset + 1)
  const low = buffer.readUInt32BE(offset + 2)
  const packed = (BigInt(low) << 16n) | (BigInt(second) << 8n) | BigInt(first)
  let magnitude = first & 0x3
  let cursor = offset + 6
  if ((first & 0x4) !== 0) {
    const { value, size } = readVarInt(buffer, cursor)
    cursor += size
    magnitude |= (value >>> 0) << 2
  }
  const unpack = bits => Math.min(Number(bits & 0x7fffn), 32766) * 2 / 32766 - 1
  const xPacked = packed >> 3n
  const yPacked = packed >> 18n
  const zPacked = packed >> 33n
  return {
    value: {
      x: unpack(xPacked) * magnitude,
      y: unpack(yPacked) * magnitude,
      z: unpack(zPacked) * magnitude
    },
    size: cursor - offset
  }
}

function sanitizeLpComponent (value) {
  if (Number.isNaN(value)) return 0
  if (value > LP_ABS_MAX) return LP_ABS_MAX
  if (value < -LP_ABS_MAX) return -LP_ABS_MAX
  return value
}

function packLpComponent (value) {
  const normalized = Math.max(0, Math.min(1, value * 0.5 + 0.5))
  return Math.round(normalized * 32766)
}

function writeLpVec3 (value, buffer, offset) {
  const v = value || { x: 0, y: 0, z: 0 }
  const x = sanitizeLpComponent(v.x ?? 0)
  const y = sanitizeLpComponent(v.y ?? 0)
  const z = sanitizeLpComponent(v.z ?? 0)
  const maxAbs = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
  if (maxAbs < LP_ABS_MIN) {
    buffer.writeUInt8(0, offset)
    return offset + 1
  }
  const scale = Math.ceil(maxAbs)
  const needsContinuation = (scale & 0x3) !== scale
  const head = needsContinuation ? (scale & 0x3) | 0x4 : scale
  const combined = BigInt(head) |
    (BigInt(packLpComponent(x / scale)) << 3n) |
    (BigInt(packLpComponent(y / scale)) << 18n) |
    (BigInt(packLpComponent(z / scale)) << 33n)
  buffer.writeUInt8(Number(combined & 0xffn), offset)
  buffer.writeUInt8(Number((combined >> 8n) & 0xffn), offset + 1)
  buffer.writeUInt32BE(Number(combined >> 16n), offset + 2)
  let cursor = offset + 6
  if (needsContinuation) {
    cursor = writeVarInt(scale >> 2, buffer, cursor)
  }
  return cursor
}

function sizeOfLpVec3 (value) {
  const v = value || { x: 0, y: 0, z: 0 }
  const x = sanitizeLpComponent(v.x ?? 0)
  const y = sanitizeLpComponent(v.y ?? 0)
  const z = sanitizeLpComponent(v.z ?? 0)
  const maxAbs = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
  if (maxAbs < LP_ABS_MIN) return 1
  const scale = Math.ceil(maxAbs)
  const needsContinuation = (scale & 0x3) !== scale
  return 6 + (needsContinuation ? sizeOfVarInt(scale >> 2) : 0)
}

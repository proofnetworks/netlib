/**
 * A Serializer converts an arbitrary JSON-compatible value to bytes and back.
 *
 * The default ({@link JSONSerializer}) is zero-dependency and UTF-8 encodes
 * `JSON.stringify`. It does NOT make messages smaller than a plain JSON string;
 * to actually compact the wire format, plug in a binary serializer such as
 * `@msgpack/msgpack`:
 *
 * ```ts
 * import { encode, decode } from '@msgpack/msgpack'
 * network.serializer = { encode, decode }
 * ```
 */
export interface Serializer {
  encode: (data: unknown) => Uint8Array
  decode: (bytes: Uint8Array) => unknown
}

/**
 * Single-byte marker placed at the front of every auto-encoded message so the
 * receiver can distinguish serialized values from raw binary sent via
 * `send()`/`broadcast()`. Values other than this are passed through untouched.
 *
 * The byte also reserves an encoding namespace: future tags (e.g. msgpack +
 * deflate, or a schema id) can be added without breaking older receivers.
 */
export const JSONTag = 0x01

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export const JSONSerializer: Serializer = {
  encode: (data) => textEncoder.encode(JSON.stringify(data)),
  decode: (bytes) => JSON.parse(textDecoder.decode(bytes))
}

# API Reference

## Network Class

### Constructor

```typescript
new Network(gameId: string, options?: NetworkOptions)
```

#### Parameters
- `gameId`: A unique identifier for your game. Can be a UUID or your Poki game ID.
- `options`: (Optional) Configuration options
  ```typescript
  interface NetworkOptions {
    signalingServer?: string;    // Custom signaling server URL
    stunServer?: string;         // Custom STUN server URL
    turnServer?: string;         // Custom TURN server URL
  }
  ```

### Methods

#### Lobby Management

##### `create(options?: LobbyOptions): Promise<void>`
Creates a new lobby.
```typescript
interface LobbyOptions {
  public?: boolean;              // Make lobby visible in listings
  maxPlayers?: number;           // Maximum number of players allowed
  password?: string;             // Optional password protection
  customData?: any;              // Custom lobby data
  canUpdateBy?: 'anyone' | 'leader' | 'creator'; // Who can update lobby settings
}
```

##### `join(code: string, password?: string): Promise<void>`
Joins an existing lobby.

##### `leave(): Promise<void>`
Leaves the current lobby without closing the network.

##### `list(filter?: object): Promise<Lobby[]>`
Lists available lobbies with optional MongoDB-style filtering.
```typescript
interface Lobby {
  code: string;          // Lobby identifier
  playerCount: number;   // Current number of players
  public: boolean;       // Whether lobby is listed
  customData: any;       // Custom lobby data
  createdAt: Date;       // Creation timestamp
  updatedAt: Date;       // Last update timestamp
  leader: string;        // Current leader's peer ID
  canUpdateBy: string;   // Who can update settings
  creator: string;       // Creator's peer ID
  hasPassword: boolean;  // Password protection status
  maxPlayers: number;    // Player limit
}
```

#### Communication

##### `send(channel: string, peerId: string, data: any): void`
Sends data to a specific peer.
- `channel`: Either 'reliable' or 'unreliable'
- `peerId`: Target peer's ID
- `data`: Data to send (string, object, or ArrayBuffer)

##### `broadcast(channel: string, data: any): void`
Sends data to all connected peers.

##### `sendJSON(channel: string, peerId: string, data: unknown): void`
Like `send`, but serializes a JSON-compatible value to binary on the wire and
auto-decodes it back to the original value on the receiving side. The `message`
event then fires with the decoded value rather than raw bytes.

##### `broadcastJSON(channel: string, data: unknown): void`
Like `broadcast`, but with the same automatic serialization as `sendJSON`.

##### `sendAuto(channel: string, peerId: string, data: unknown): void`
Like `sendJSON`, but uses an **automatic, zero-config schema codec** — no schema
declarations required. Object key shapes are interned into small ids that are
synchronised in-band, so repeated messages of the same shape drop their field
names entirely. Typically 40–55% smaller than JSON for steady-state game packets.

The receiving `message` event fires with the fully decoded value. The first
message of each new shape is sent self-describing (full size); every message
after is compact. Synchronisation is loss-tolerant — it falls back to the
self-describing form until the peer acknowledges the shape (acks travel on the
reliable `control` channel), so a dropped packet only delays compaction and
never corrupts data.

##### `broadcastAuto(channel: string, data: unknown): void`
Like `broadcast`, with the same automatic schema codec as `sendAuto`.

##### `interestBroadcast(channel: string, data: any, interested: (peer: Peer) => boolean): void`
Broadcast only to the peers the `interested` predicate accepts — area-of-interest
(AoI) / relevance filtering. Because netlib is full-mesh, an ordinary `broadcast`
sends to all N−1 peers; interest filtering lets you send a packet only to the
peers that care about it (spatially near, same team, same region, …), which is
the main lever for scaling player counts. The predicate runs once per connected
peer — track whatever state it needs (e.g. positions) keyed by `peer.id`.

```js
// only peers within 500 units of the sender
network.interestBroadcast('unreliable', state, peer => near(positions.get(peer.id)))
```

##### `interestBroadcastAuto(channel: string, data: unknown, interested: (peer: Peer) => boolean): void`
Like `interestBroadcast`, but encodes with the automatic schema codec
(`sendAuto`). Recommended for game state: interest filtering cuts the number of
recipients while the binary codec cuts the bytes per recipient — the two savings
compound.

> Notes: leaf values carry a one-byte type marker, so a field that changes type
> between messages is always safe. Arrays of same-shape objects (e.g. a player
> list `[{id,x,y}, …]`) are encoded with their keys written once instead of per
> element, so they grow by values only — a 5-entry list is ~65% smaller than
> JSON. Heterogeneous arrays, mixed-type arrays, and primitives use a
> self-describing fallback. Wildly variable object shapes spawn many interned
> ids — best for games with a stable set of message shapes.

###### Custom serializer
Auto-encoded messages are tagged with a single leading byte so they coexist with
raw `send`/`broadcast` traffic on the same channel. The default serializer is
zero-dependency JSON (UTF-8 encoded) — it does **not** shrink payloads versus a
JSON string. Assign a binary serializer to compact the wire format (both peers
must use a compatible one):

```typescript
import { encode, decode } from '@msgpack/msgpack'
network.serializer = { encode, decode }
```

> **Caveat:** if you mix raw binary `send()` and `sendJSON()` on the *same*
> channel, a raw payload whose first byte happens to equal the tag byte (`0x01`)
> would be misread as encoded. Use a dedicated channel for raw binary if you
> need both.

##### `close(): void`
Disconnects everything and cleans up resources.

### Events

Subscribe to events using `network.on(eventName, callback)`:

#### Connection Events
- `'ready'`: Network is ready to create/join lobbies
- `'error'`: Network error occurred
- `'connected'`: New peer connected
- `'disconnected'`: Peer disconnected

#### Lobby Events
- `'lobby'`: Lobby created/joined
- `'left'`: Left lobby
- `'update'`: Lobby settings updated

#### Communication Events
- `'message'`: Received data from peer

## Peer Class

```typescript
interface Peer {
  id: string;          // Unique peer identifier
  maxMessageSize: number | null; // Max bytes per data channel message for this peer
  latency?: {
    last: number;      // Most recent latency measurement (in ms)
    average: number;   // Average latency over time
    jitter: number;    // Variation in latency
    max: number;       // Maximum observed latency
    min: number;       // Minimum observed latency
  };
}
```

##### `peer.maxMessageSize: number | null` (read-only)
Maximum message size, in bytes, that can be sent in a single WebRTC data channel message to this peer.

- `null`: the SCTP transport is not available yet or unsupported in the current environment.
- `0`: no practical message size limit is reported by the transport.
- `> 0`: maximum safe payload size in bytes.

Notes:
- This value is negotiated per peer and can differ across connections.
- Use this to decide when to chunk large payloads.
- If this is `null` or `0` you should use a conservative message size such as `16 * 1024` bytes for large payloads.

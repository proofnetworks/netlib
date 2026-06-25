import { EventEmitter } from 'eventemitter3'

import { DefaultDataChannels, DefaultRTCConfiguration, DefaultSignalingURL } from '.'
import { LobbyListEntry, LobbySettings, PeerConfiguration } from './types'
import Signaling, { SignalingError } from './signaling'
import Peer from './peer'
import Credentials from './credentials'
import { JSONSerializer, Serializer } from './serializer'

interface NetworkListeners {
  ready: () => void | Promise<void>
  lobby: (code: string, lobbyInfo: LobbyListEntry) => void | Promise<void>
  left: () => void | Promise<void>
  leader: (leader: string) => void | Promise<void>
  lobbyUpdated: (code: string, settings: LobbySettings) => void | Promise<void>
  connecting: (peer: Peer) => void | Promise<void>
  connected: (peer: Peer) => void | Promise<void>
  reconnecting: (peer: Peer) => void | Promise<void>
  reconnected: (peer: Peer) => void | Promise<void>
  disconnected: (peer: Peer) => void | Promise<void>
  signalingreconnected: () => void | Promise<void>
  failed: () => void | Promise<void>
  // For send()/broadcast() `data` is raw (string | Blob | ArrayBuffer |
  // ArrayBufferView); for sendJSON()/broadcastJSON() it is the auto-decoded
  // value (any JSON type). Typed `unknown` to cover both — narrow before use.
  message: (peer: Peer, channel: string, data: unknown) => void | Promise<void>
  close: (reason?: string) => void | Promise<void>
  rtcerror: (e: Event) => void | Promise<void> // TODO: Figure out how to make this e type be RTCErrorEvent
  signalingerror: (e: SignalingError) => void | Promise<void>
}

export default class Network extends EventEmitter<NetworkListeners> {
  private _closing: boolean = false
  public readonly peers: Map<string, Peer>
  private readonly signaling: Signaling
  private readonly credentials: Credentials
  public dataChannels: { [label: string]: RTCDataChannelInit } = DefaultDataChannels

  /**
   * Serializer used by sendJSON()/broadcastJSON(). Defaults to a zero-dependency
   * JSON serializer; assign a binary serializer (e.g. `@msgpack/msgpack`'s
   * `{ encode, decode }`) to compact the wire format. Both peers must use a
   * compatible serializer.
   */
  public serializer: Serializer = JSONSerializer

  public log: (...data: any[]) => void = (...args: any[]) => {} // console.log

  private readonly unloadListener: () => void

  constructor (public readonly gameID: string, private readonly peerConfig: PeerConfiguration = DefaultRTCConfiguration, signalingURL: string = DefaultSignalingURL) {
    super()
    this.peers = new Map<string, Peer>()
    this.signaling = new Signaling(this, this.peers, signalingURL)
    this.credentials = new Credentials(this.signaling)

    this.unloadListener = () => this.close()
    if (typeof window !== 'undefined') {
      window.addEventListener('unload', this.unloadListener)
    }
  }

  async list (filter?: object, sort?: object, limit?: number): Promise<LobbyListEntry[]> {
    if (this._closing || this.signaling.receivedID === undefined) {
      return []
    }
    const filterString = (filter != null) ? JSON.stringify(filter) : undefined
    const sortString = (sort != null) ? JSON.stringify(sort) : undefined
    const reply = await this.signaling.request({
      type: 'list',
      filter: filterString,
      sort: sortString,
      limit
    })
    if (reply.type === 'lobbies') {
      return reply.lobbies
    }
    return []
  }

  async create (settings?: LobbySettings): Promise<string> {
    if (this._closing || this.signaling.receivedID === undefined) {
      return ''
    }
    const reply = await this.signaling.request({
      type: 'create',
      ...settings
    })
    if (reply.type === 'joined') {
      return reply.lobbyInfo.code
    }
    return ''
  }

  async join (lobby: string, password?: string): Promise<LobbyListEntry | undefined> {
    if (this._closing || this.signaling.receivedID === undefined) {
      return undefined
    }
    const reply = await this.signaling.request({
      type: 'join',
      lobby,
      password
    })
    if (reply.type === 'joined') {
      return reply.lobbyInfo
    }
    return undefined
  }

  async setLobbySettings (settings: LobbySettings): Promise<true | Error> {
    if (this._closing || this.signaling.receivedID === undefined) {
      return new Error('network is closing or not connected')
    }
    await this.signaling.request({
      type: 'lobbyUpdate',
      ...settings
    })
    return true
  }

  async leave (): Promise<void> {
    if (this._closing || this.signaling.receivedID === undefined || this.signaling.currentLobby === undefined) {
      return
    }
    await this.signaling.request({ type: 'leave' })
    this.peers.forEach(peer => peer.close('left lobby'))
  }

  close (reason?: string): void {
    if (this._closing || this.signaling.receivedID === undefined) {
      return
    }
    this._closing = true
    this.emit('close', reason)

    if (this.id !== '') {
      this.signaling.send({
        type: 'close',
        id: this.id,
        reason: reason ?? 'normal closure'
      })
    }

    this.peers.forEach(peer => peer.close(reason))
    this.signaling.close()

    if (typeof window !== 'undefined') {
      window.removeEventListener('unload', this.unloadListener)
    }
  }

  send (channel: string, peerID: string, data: string | Blob | ArrayBuffer | ArrayBufferView): void {
    if (!(channel in this.dataChannels)) {
      throw new Error('unknown channel ' + channel)
    }
    if (this.peers.has(peerID)) {
      this.peers.get(peerID)?.send(channel, data)
    }
  }

  broadcast (channel: string, data: string | Blob | ArrayBuffer | ArrayBufferView): void {
    if (!(channel in this.dataChannels)) {
      throw new Error('unknown channel ' + channel)
    }
    this.peers.forEach(peer => peer.send(channel, data))
  }

  /**
   * Send a JSON-compatible value to a specific peer. The value is serialized to
   * binary (see {@link serializer}) and auto-decoded on the receiving side
   * before the `message` event fires.
   */
  sendJSON (channel: string, peerID: string, data: unknown): void {
    if (!(channel in this.dataChannels)) {
      throw new Error('unknown channel ' + channel)
    }
    if (this.peers.has(peerID)) {
      this.peers.get(peerID)?.sendEncoded(channel, data)
    }
  }

  /**
   * Broadcast a JSON-compatible value to all connected peers. See {@link sendJSON}.
   */
  broadcastJSON (channel: string, data: unknown): void {
    if (!(channel in this.dataChannels)) {
      throw new Error('unknown channel ' + channel)
    }
    this.peers.forEach(peer => peer.sendEncoded(channel, data))
  }

  /**
   * Send a JSON-compatible value to a specific peer using the automatic schema
   * codec — zero config, no schema declarations, and far more compact than
   * sendJSON for repeated message shapes. The receiving `message` event fires
   * with the decoded value.
   */
  sendAuto (channel: string, peerID: string, data: unknown): void {
    if (!(channel in this.dataChannels)) {
      throw new Error('unknown channel ' + channel)
    }
    if (this.peers.has(peerID)) {
      this.peers.get(peerID)?.sendAuto(channel, data)
    }
  }

  /**
   * Broadcast a JSON-compatible value to all connected peers using the automatic
   * schema codec. See {@link sendAuto}.
   */
  broadcastAuto (channel: string, data: unknown): void {
    if (!(channel in this.dataChannels)) {
      throw new Error('unknown channel ' + channel)
    }
    this.peers.forEach(peer => peer.sendAuto(channel, data))
  }

  /**
   * Broadcast only to peers the `interested` predicate accepts — area-of-interest
   * / relevance filtering. Use it to avoid the full O(N) mesh fan-out: send a
   * packet just to the peers that care about it (spatially near, same team, same
   * region, …). The predicate runs once per connected peer; track whatever state
   * it needs (e.g. positions received from peers) keyed by `peer.id`.
   *
   * @example
   * // only peers within 500 units of the sender
   * network.interestBroadcast('unreliable', state, peer => near(positions.get(peer.id)))
   */
  interestBroadcast (channel: string, data: string | Blob | ArrayBuffer | ArrayBufferView, interested: (peer: Peer) => boolean): void {
    if (!(channel in this.dataChannels)) {
      throw new Error('unknown channel ' + channel)
    }
    this.peers.forEach(peer => {
      if (interested(peer)) {
        peer.send(channel, data)
      }
    })
  }

  /**
   * Like {@link interestBroadcast}, but encodes the value with the automatic
   * schema codec (see {@link sendAuto}). This is the recommended path for game
   * state: interest filtering cuts the number of recipients while the binary
   * codec cuts the bytes per recipient — the two savings compound.
   */
  interestBroadcastAuto (channel: string, data: unknown, interested: (peer: Peer) => boolean): void {
    if (!(channel in this.dataChannels)) {
      throw new Error('unknown channel ' + channel)
    }
    this.peers.forEach(peer => {
      if (interested(peer)) {
        peer.sendAuto(channel, data)
      }
    })
  }

  /**
   * @internal
   */
  async _addPeer (id: string, polite: boolean): Promise<void> {
    if (this.peers.has(id)) {
      return
    }

    const config = await this.credentials.fillCredentials(this.peerConfig)

    if (this.peers.has(id)) {
      return
    }

    config.iceServers = config.iceServers?.filter(server => !(server.urls.includes('turn:') && server.username === undefined))

    const peer = new Peer(this, this.signaling, id, config, polite)
    this.peers.set(id, peer)
  }

  /**
   * @internal
   */
  _removePeer (peer: Peer): boolean {
    return this.peers.delete(peer.id)
  }

  /**
   * @internal
   */
  _prefetchTURNCredentials (): void {
    this.credentials.fillCredentials(this.peerConfig).catch(() => {})
  }

  /**
   * @internal
   */
  _onSignalingError (e: SignalingError): void {
    this.emit('signalingerror', e)
    if (this.listenerCount('signalingerror') === 0) {
      console.error('signallingerror not handled:', e)
    }
    void this.signaling.event('signaling', 'error', { error: JSON.stringify(e) })
  }

  /**
   * @internal
   */
  _forceReconnectSignaling (): void {
    this.signaling.close()
  }

  get id (): string {
    return this.signaling.receivedID ?? ''
  }

  get closing (): boolean {
    return this._closing
  }

  get size (): number {
    return this.peers.size
  }

  get currentLobby (): string | undefined {
    return this.signaling.currentLobby
  }

  get currentLobbyInfo (): LobbyListEntry | undefined {
    return this.signaling.currentLobbyInfo
  }

  get currentLeader (): string | null | undefined {
    return this.signaling.currentLeader
  }
}

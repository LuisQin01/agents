import type { RpcStub } from "capnweb";
import {
  CAPNWEB_TRANSPORT_SEND,
  capnWebTransportUrl,
  type TransportClientEvents,
  type TransportHostPipe,
  type TransportMessage
} from "./transport-protocol";

/**
 * A WebSocket-shaped client for the Cap'n Web connection transport.
 *
 * It has the constructor, `readyState`, `send()`, `close()`, and events of
 * a `WebSocket`, so PartySocket (and therefore `useAgent` and
 * `AgentClient`) can drive it as a drop-in socket implementation and keep
 * owning reconnection, buffering, and backoff. Frames sent here travel
 * through the host's pipe method; frames from the host arrive as
 * `message` events.
 *
 * @experimental The transport is experimental.
 */
export class CapnWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readonly url: string;
  readyState = CapnWebSocket.CONNECTING;
  binaryType: BinaryType = "arraybuffer";
  bufferedAmount = 0;
  extensions = "";
  protocol = "";
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  #socket?: WebSocket;
  #root?: RpcStub<TransportHostPipe>;

  constructor(url: string | URL, protocols?: string | string[]) {
    super();
    this.url = capnWebTransportUrl(url);
    void this.#connect(protocols).catch(() => {
      if (this.readyState !== CapnWebSocket.CONNECTING) return;
      this.#socket?.close();
      this.readyState = CapnWebSocket.CLOSED;
      this.dispatchEvent(new Event("error"));
      this.dispatchEvent(new CloseEvent("close", { code: 1006 }));
    });
  }

  async #connect(protocols?: string | string[]): Promise<void> {
    // PartySocket buffers sends while we load. Open the wire only once
    // the session can receive the host's first frames.
    const { newWebSocketRpcSession, RpcTarget } = await import("capnweb");
    if (this.readyState !== CapnWebSocket.CONNECTING) return;

    class Inbox extends RpcTarget implements TransportClientEvents {
      constructor(private readonly socket: CapnWebSocket) {
        super();
      }

      message(value: TransportMessage): void {
        this.socket.dispatchEvent(new MessageEvent("message", { data: value }));
      }
    }

    const socket = protocols
      ? new WebSocket(this.url, protocols)
      : new WebSocket(this.url);
    this.#socket = socket;
    this.#root = newWebSocketRpcSession<TransportHostPipe>(
      socket,
      new Inbox(this)
    );
    socket.addEventListener("open", () => {
      if (this.readyState !== CapnWebSocket.CONNECTING) return;
      this.readyState = CapnWebSocket.OPEN;
      this.protocol = socket.protocol;
      this.dispatchEvent(new Event("open"));
    });
    socket.addEventListener("close", (event) => {
      this.readyState = CapnWebSocket.CLOSED;
      this.dispatchEvent(
        new CloseEvent("close", {
          code: event.code,
          reason: event.reason,
          wasClean: event.wasClean
        })
      );
    });
    socket.addEventListener("error", () => {
      this.dispatchEvent(new Event("error"));
    });
  }

  override dispatchEvent(event: Event): boolean {
    const handler = Reflect.get(this, `on${event.type}`) as unknown;
    if (typeof handler === "function") Reflect.apply(handler, this, [event]);
    return super.dispatchEvent(event);
  }

  /**
   * Invoke one of the host's native callables on the session root. The
   * result keeps Cap'n Web semantics: an `RpcTarget` arrives as a live
   * stub, a `ReadableStream` streams, and chained calls pipeline.
   */
  invoke(method: string, args: unknown[]): Promise<unknown> {
    if (this.readyState !== CapnWebSocket.OPEN || !this.#root) {
      return Promise.reject(new Error("Connection closed"));
    }
    // The root stub answers every property with a callable, so an unknown
    // method is only detected by the host, which rejects the call. The
    // result is an RpcPromise; resolve through a plain Promise so callers
    // hold nothing exotic.
    const root = this.#root as unknown as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    return Promise.resolve(root[method](...args));
  }

  send(data: TransportMessage): void {
    if (this.readyState !== CapnWebSocket.OPEN || !this.#root) {
      throw new DOMException("WebSocket is not open", "InvalidStateError");
    }
    void this.#root[CAPNWEB_TRANSPORT_SEND](data).catch(() => {
      this.dispatchEvent(new Event("error"));
    });
  }

  close(code?: number, reason?: string): void {
    if (this.readyState >= CapnWebSocket.CLOSING) return;
    this.readyState = CapnWebSocket.CLOSING;
    if (!this.#socket) {
      // Cancelled during the import. No native close event will arrive.
      queueMicrotask(() => {
        this.readyState = CapnWebSocket.CLOSED;
        this.dispatchEvent(new CloseEvent("close", { code, reason }));
      });
      return;
    }
    try {
      this.#root?.[Symbol.dispose]();
    } catch {
      // The session is already gone; closing the socket is enough.
    }
    this.#socket.close(code, reason);
  }
}

/**
 * A `CapnWebSocket` subclass that reports each instance it constructs.
 * PartySocket instantiates the class it is given; this is how a client
 * gets hold of the live socket to call `invoke()` without reaching into
 * PartySocket internals.
 */
export function boundCapnWebSocket(
  onCreate: (socket: CapnWebSocket) => void
): typeof CapnWebSocket {
  return class BoundCapnWebSocket extends CapnWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      onCreate(this);
    }
  };
}

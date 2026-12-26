import { afterEach, describe, expect, it, vi } from "vitest";
import { CapnWebSocket } from "../websockets/capnweb-socket";

describe("CapnWebSocket startup", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("capnweb");
  });

  it("does not open a socket after cancellation during the import", async () => {
    const connect = vi.fn();
    vi.stubGlobal("WebSocket", connect);
    const socket = new CapnWebSocket("wss://example.com");
    const close = vi.fn();
    socket.onclose = close;

    socket.close(1000, "cancelled");
    expect(socket.readyState).toBe(socket.CLOSING);
    await vi.dynamicImportSettled();

    expect(connect).not.toHaveBeenCalled();
    expect(socket.readyState).toBe(socket.CLOSED);
    expect(close).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: 1000, reason: "cancelled" })
    );
  });

  it("reports a failed import as a connection failure", async () => {
    vi.doMock("capnweb", () => {
      throw new Error("Chunk unavailable");
    });
    const socket = new CapnWebSocket("wss://example.com");
    const events: string[] = [];
    socket.onerror = () => events.push("error");
    socket.onclose = (event) => events.push(`close ${event.code}`);
    await vi.dynamicImportSettled();

    expect(socket.readyState).toBe(socket.CLOSED);
    expect(events).toEqual(["error", "close 1006"]);
  });
});

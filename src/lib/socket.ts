import { io, type Socket } from "socket.io-client";
import { useTripStore } from "@/store/tripStore";
import { getApiBase, getAuthToken, setAuthToken } from "./api";

let socket: Socket | null = null;
const roomRefs = new Map<string, number>();

export function getSocket(): Socket {
  const token = getAuthToken();
  if (!socket) {
    socket = io(getApiBase() || window.location.origin, {
      auth: { token },
      autoConnect: Boolean(token),
      transports: ["polling", "websocket"],
    });

    socket.on("connect", () => {
      useTripStore.getState().setConnectionState("connected");
      // Re-join every active trip room after a network blip/reconnect
      for (const tripId of roomRefs.keys()) {
        socket?.emit("trip:join", tripId);
      }
    });

    socket.io.on("reconnect_attempt", () => {
      useTripStore.getState().setConnectionState("reconnecting");
    });

    socket.on("disconnect", () => {
      useTripStore.getState().setConnectionState(navigator.onLine ? "reconnecting" : "offline");
    });

    socket.on("connect_error", (err) => {
      useTripStore.getState().setConnectionState("reconnecting");
      if (err.message === "UNAUTHORIZED") {
        setAuthToken(null);
        socket?.disconnect();
      }
    });
  } else {
    socket.auth = { token };
    if (token && !socket.connected) socket.connect();
  }
  return socket;
}

export function reconnectSocket(): void {
  if (socket) {
    const token = getAuthToken();
    socket.auth = { token };
    socket.disconnect();
    if (token) {
      socket.connect();
    }
  }
}

/** Join a Socket.IO trip room with reference counting so multiple hooks share safely. */
export function subscribeTripRoom(tripId: string): () => void {
  const s = getSocket();
  const prev = roomRefs.get(tripId) ?? 0;
  roomRefs.set(tripId, prev + 1);
  if (prev === 0 && s.connected) {
    s.emit("trip:join", tripId);
  }

  return () => {
    const cur = (roomRefs.get(tripId) ?? 1) - 1;
    if (cur <= 0) {
      roomRefs.delete(tripId);
      s.emit("trip:leave", tripId);
    } else {
      roomRefs.set(tripId, cur);
    }
  };
}

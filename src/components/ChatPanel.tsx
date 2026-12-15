import { useEffect, useRef, useState } from "react";
import { parseSosCoords } from "@/lib/sos";
import type { Member, TripMessage } from "@/lib/trip-sync";
import { cn } from "@/lib/utils";
import { VOICE_LANG_OPTIONS, type VoiceLangMode } from "@/lib/voice";
import { Button, Icon, VEHICLE_HEX } from "./UI";

const QUICK_REPLIES = ["On my way", "Copy that", "Stopping in 5 min", "Where are you?"];

export function ChatPanel({
  messages,
  members,
  myId,
  autoSpeak = true,
  onToggleAutoSpeak,
  voiceLang = "auto",
  onChangeVoiceLang,
  onSpeakMessage,
  onSend,
  onNavigateCoords,
}: {
  messages: TripMessage[];
  members: Member[];
  myId: string;
  autoSpeak?: boolean;
  onToggleAutoSpeak?: () => void;
  voiceLang?: VoiceLangMode;
  onChangeVoiceLang?: (lang: VoiceLangMode) => void;
  onSpeakMessage?: (text: string) => void;
  onSend: (text: string) => Promise<void>;
  onNavigateCoords?: (coords: { lat: number; lng: number }, senderName: string) => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const sendValue = async (msgText: string) => {
    const clean = msgText.trim();
    if (!clean || sending) return;
    setSending(true);
    try {
      await onSend(clean);
      setText("");
    } finally {
      setSending(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendValue(text);
  };

  return (
    <div className="flex flex-col h-full min-h-[260px]">
      {(onToggleAutoSpeak || onChangeVoiceLang) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-outline/70">
          <span className="text-[12px] text-on-surface-muted flex items-center gap-1.5">
            <Icon name="campaign" className="text-[16px] text-primary" />
            <span>Broadcasts show &amp; speak</span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {onChangeVoiceLang && (
              <label className="inline-flex items-center gap-1 h-7 px-2 rounded-full bg-surface-variant text-on-surface text-[11px] font-medium border border-outline/60">
                <Icon name="language" className="text-[13px] text-primary" />
                <select
                  aria-label="Speech language"
                  value={voiceLang}
                  onChange={(e) => onChangeVoiceLang(e.target.value as VoiceLangMode)}
                  className="bg-transparent text-[11px] font-medium text-on-surface outline-none cursor-pointer pr-0.5"
                >
                  {VOICE_LANG_OPTIONS.map((opt) => (
                    <option
                      key={opt.value}
                      value={opt.value}
                      className="bg-surface text-on-surface"
                    >
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {onToggleAutoSpeak && (
              <button
                type="button"
                onClick={onToggleAutoSpeak}
                aria-pressed={autoSpeak}
                className={cn(
                  "inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer shrink-0",
                  autoSpeak
                    ? "bg-primary-container text-primary"
                    : "bg-surface-variant text-on-surface-muted",
                )}
              >
                <Icon name={autoSpeak ? "volume_up" : "volume_off"} className="text-[14px]" />
                <span>{autoSpeak ? "Auto-speak ON" : "Auto-speak OFF"}</span>
              </button>
            )}
          </div>
        </div>
      )}
      <div className="flex-1 overflow-y-auto space-y-2 pr-1">
        {messages.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <Icon name="chat" className="text-[48px] text-on-surface-muted/40 mx-auto block" />
            <p className="text-[13px] text-on-surface-muted">
              No messages yet. Type anything to show and speak aloud on every convoy phone.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const member = members.find((u) => u.userId === m.userId);
            const sender = member?.displayName ?? "Driver";
            const mine = m.userId === myId;
            const sosCoords = m.kind === "sos" ? parseSosCoords(m.body) : null;
            const timeStr = new Date(m.at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            });

            return (
              <div
                key={m.id}
                className={cn(
                  "rounded-[12px] px-3 py-2 text-[13px] max-w-[88%]",
                  m.kind === "sos"
                    ? "bg-separated/15 text-separated font-medium max-w-full border border-separated/30"
                    : m.kind === "quick"
                      ? "bg-drifting/15 text-on-surface font-medium max-w-full"
                      : mine
                        ? "ml-auto bg-primary-container text-on-surface"
                        : "bg-surface-dim text-on-surface",
                )}
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  {!mine ? (
                    <span
                      className="text-[11px] font-semibold"
                      style={{ color: member ? VEHICLE_HEX[member.color] : undefined }}
                    >
                      {sender}
                    </span>
                  ) : (
                    <span className="text-[10px] text-on-surface-muted">You</span>
                  )}
                  <div className="flex items-center gap-1">
                    {onSpeakMessage && (
                      <button
                        type="button"
                        aria-label="Speak message aloud"
                        onClick={() => onSpeakMessage(`${mine ? "You" : sender} said: ${m.body}`)}
                        className="h-5 w-5 rounded-full flex items-center justify-center text-on-surface-muted hover:text-primary hover:bg-surface-variant cursor-pointer"
                      >
                        <Icon name="volume_up" className="text-[13px]" />
                      </button>
                    )}
                    <span className="text-[10px] text-on-surface-muted tabular-nums">
                      {timeStr}
                    </span>
                  </div>
                </div>
                <div className="break-words">{m.body}</div>
                {sosCoords && onNavigateCoords && (
                  <button
                    type="button"
                    onClick={() => onNavigateCoords(sosCoords, sender)}
                    className="mt-2 inline-flex h-8 items-center gap-1 rounded-full bg-separated px-3 text-[12px] font-semibold text-white dark:text-[#171717] hover:brightness-95 cursor-pointer"
                  >
                    <Icon name="directions" className="text-[16px]" />
                    <span>Go to {sender} in app</span>
                  </button>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Quick Reply Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-2 pb-1">
        {QUICK_REPLIES.map((qr) => (
          <button
            key={qr}
            type="button"
            disabled={sending}
            onClick={() => void sendValue(qr)}
            className="shrink-0 h-8 rounded-full border border-outline bg-surface px-3 text-[12px] font-medium text-on-surface hover:bg-surface-variant cursor-pointer"
          >
            {qr}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="pt-2 border-t border-outline flex items-center gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type message to display & speak on all phones..."
          className="flex-1 h-11 rounded-full bg-surface-dim px-4 text-[14px] text-on-surface outline-none border border-outline focus:border-primary"
        />
        <Button type="submit" disabled={!text.trim() || sending} className="h-11 px-4">
          <Icon name="send" />
        </Button>
      </form>
    </div>
  );
}

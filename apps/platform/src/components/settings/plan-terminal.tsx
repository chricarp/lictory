import { Terminal as Screen } from "@xterm/headless/lib-headless/xterm-headless.mjs";
import {
  signInTerminal,
  signInResult,
  type SignInResult,
} from "@lictory/machine-protocol/sign-ins";
import { ClipboardPaste, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { CopyButton } from "@lictory/ui/command-block";
import { Button, buttonClass } from "@lictory/ui/button";
import { toast } from "@lictory/ui/toast";
import { deviceCode, linesOf, vendorLink, type Run } from "./terminal-screen";
import { tr, trServer } from "@lictory/core/i18n/text";

const keys: Record<string, string> = {
  Enter: "\r",
  Backspace: "\u007f",
  Delete: "\u001b[3~",
  ArrowUp: "\u001b[A",
  ArrowDown: "\u001b[B",
  ArrowRight: "\u001b[C",
  ArrowLeft: "\u001b[D",
};

/**
 * A program on a machine, through the hub. What it prints is only ever in this page's memory. Reports
 * once how it ended, which the machine says and not the program.
 */
export default function Terminal({
  path,
  hosts,
  label,
  onResult,
}: {
  path: string;
  /** Where the program's link may lead. */
  hosts: readonly string[];
  label: string;
  onResult: (result: SignInResult) => void;
}) {
  const [lines, setLines] = useState<Run[][]>([]);
  const [linked, setLinked] = useState<string[]>([]);
  const screen = useRef<Screen | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const report = useRef(onResult);
  useEffect(() => {
    report.current = onResult;
  });

  useEffect(() => {
    let over = false;
    let frame = 0;
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin) {
      report.current({
        account: null,
        problem: tr("Could not open this sign-in address."),
      });
      return;
    }
    url.protocol = url.protocol.replace("http", "ws");
    const ws = (socket.current = new WebSocket(url));
    ws.binaryType = "arraybuffer";
    const end = (result: SignInResult) => {
      if (over) return;
      over = true;
      report.current(result);
    };
    const term = new Screen({
      ...signInTerminal,
      scrollback: 500,
      allowProposedApi: true,
    });
    screen.current = term;
    term.onData(
      (answer) =>
        ws.readyState === ws.OPEN && ws.send(new TextEncoder().encode(answer)),
    );
    term.parser.registerOscHandler(8, (data) => {
      const target = data.slice(data.indexOf(";") + 1);
      if (target)
        setLinked((all) => (all.includes(target) ? all : [...all, target]));
      return true;
    });

    ws.addEventListener(
      "message",
      ({ data }: MessageEvent<string | ArrayBuffer>) => {
        if (typeof data === "string") {
          try {
            const { account, problem } = signInResult.parse(JSON.parse(data));
            end({ account, problem: problem && trServer(problem) });
          } catch {
            end({
              account: null,
              problem: tr("The machine sent an invalid reply. Try again."),
            });
          }
          return;
        }
        term.write(new Uint8Array(data), () => {
          if (over) return;
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => setLines(linesOf(term)));
        });
      },
    );
    ws.addEventListener("close", () =>
      end({ account: null, problem: tr("The connection broke. Start again.") }),
    );
    return () => {
      over = true;
      cancelAnimationFrame(frame);
      ws.close();
      term.dispose();
      screen.current = null;
    };
  }, [path]);

  const type = (text: string) => {
    if (text && socket.current?.readyState === WebSocket.OPEN)
      socket.current.send(new TextEncoder().encode(text));
  };
  const paste = (text: string) => {
    const clean = text.trim();
    type(
      screen.current?.modes.bracketedPasteMode
        ? `\u001b[200~${clean}\u001b[201~`
        : clean,
    );
    input.current?.focus();
  };
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.metaKey || event.altKey) return;
    const interrupt =
      event.ctrlKey && event.key === "c" && !getSelection()?.toString();
    const sent = interrupt
      ? "\u0003"
      : event.ctrlKey
        ? undefined
        : keys[event.key];
    if (!sent) return;
    event.preventDefault();
    type(sent);
  };

  const texts = lines.map((line) => line.map((run) => run.text).join(""));
  const link = vendorLink([...texts, ...linked], hosts);
  const code = deviceCode(texts);
  return (
    <div className="space-y-3">
      <label className="relative block rounded-lg border bg-muted/50 has-focus-visible:outline-2 has-focus-visible:outline-ring">
        <span
          role="log"
          aria-label={label}
          className="block max-h-[45dvh] min-h-44 cursor-text overflow-y-auto px-3 py-2.5 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap select-text"
        >
          {!lines.length && (
            <span className="text-muted-foreground">
              {tr("Starting {label}", { label })}
            </span>
          )}
          {lines.map((line, y) => (
            <span key={y} className="block min-h-5">
              {line.map((run, x) => (
                <span key={x} className={run.look}>
                  {run.text}
                </span>
              ))}
            </span>
          ))}
        </span>
        <textarea
          ref={input}
          data-autofocus=""
          aria-label={tr("Type to {label}", { label })}
          rows={1}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          className="absolute bottom-0 left-0 size-px resize-none overflow-hidden opacity-0"
          value=""
          onChange={(e) => type(e.target.value)}
          onPaste={(e) => {
            e.preventDefault();
            paste(e.clipboardData.getData("text"));
          }}
          onKeyDown={press}
        />
      </label>
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className={buttonClass()}
            onClick={() => input.current?.focus()}
          >
            <ExternalLink aria-hidden />
            {tr("Open {hostname}", { hostname: new URL(link).hostname })}
          </a>
        )}
        {link && !code && (
          <Button
            onClick={async () => {
              try {
                paste(await navigator.clipboard.readText());
              } catch {
                toast({
                  type: "error",
                  title: tr("Click the terminal and paste the code there."),
                });
              }
            }}
          >
            <ClipboardPaste aria-hidden />
            {tr("Paste the code")}
          </Button>
        )}
        {link && code && (
          <span className="flex items-center gap-1">
            <code className="font-mono text-sm font-semibold">{code}</code>
            <CopyButton text={code} label={tr("Copy the code")} />
          </span>
        )}
      </div>
    </div>
  );
}

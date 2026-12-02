"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

type DetectedBarcode = { rawValue: string };
type BarcodeDetectorLike = { detect(source: HTMLVideoElement): Promise<DetectedBarcode[]> };
type BarcodeDetectorCtor = {
  new (options: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
};

type ScanState = "idle" | "starting" | "scanning" | "unsupported" | "denied" | "failed";

const SCAN_INTERVAL_MS = 250;

function detectorCtor(): BarcodeDetectorCtor | null {
  if (typeof window === "undefined") return null;
  const ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return ctor ?? null;
}

/**
 * The camera is a convenience. It starts only on a tap, stops the moment a
 * code is read, and every failure points at the typed-code field below.
 */
export function QrScanner({ onDetected }: { onDetected: (raw: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const [state, setState] = useState<ScanState>("idle");

  const stop = useCallback(() => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    const ctor = detectorCtor();
    if (!ctor || !navigator.mediaDevices?.getUserMedia) {
      setState("unsupported");
      return;
    }
    void ctor.getSupportedFormats?.().then((formats) => {
      if (!formats.includes("qr_code")) setState("unsupported");
    });
    return stop;
  }, [stop]);

  async function start() {
    const ctor = detectorCtor();
    const video = videoRef.current;
    if (!ctor || !video) {
      setState("unsupported");
      return;
    }
    setState("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      video.srcObject = stream;
      await video.play();
      setState("scanning");
      const detector = new ctor({ formats: ["qr_code"] });
      const tick = async () => {
        if (!streamRef.current) return;
        try {
          const codes = await detector.detect(video);
          const raw = codes.find((code) => code.rawValue)?.rawValue;
          if (raw) {
            stop();
            setState("idle");
            onDetectedRef.current(raw);
            return;
          }
        } catch {
          // A frame that is not ready yet; try the next one.
        }
        timerRef.current = window.setTimeout(tick, SCAN_INTERVAL_MS);
      };
      void tick();
    } catch (err) {
      stop();
      const name = err instanceof DOMException ? err.name : "";
      setState(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "failed");
    }
  }

  const message: Partial<Record<ScanState, string>> = {
    unsupported: "This browser cannot scan QR codes. Type the shop's code below instead.",
    denied: "Camera access is off. Type the shop's code below, or allow the camera in your browser settings.",
    failed: "The camera did not start. Type the shop's code below instead.",
  };

  return (
    <div className="space-y-3">
      <div
        className={
          state === "scanning" || state === "starting"
            ? "relative overflow-hidden rounded-xl border border-line bg-ink"
            : "hidden"
        }
      >
        <video ref={videoRef} className="aspect-square w-full object-cover" muted playsInline aria-label="Camera preview" />
        <div className="pointer-events-none absolute inset-8 rounded-lg border-2 border-paper/80" aria-hidden />
      </div>

      {state === "scanning" ? (
        <p className="text-caption text-ink-muted" role="status">
          Point the camera at the shop&apos;s QR code.
        </p>
      ) : null}

      {message[state] ? (
        <p className="text-body text-ink-muted" role="status">
          {message[state]}
        </p>
      ) : null}

      {state === "idle" || state === "denied" || state === "failed" ? (
        <Button type="button" variant="outline" className="w-full" size="lg" onClick={() => void start()}>
          Scan with camera
        </Button>
      ) : null}

      {state === "scanning" || state === "starting" ? (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => {
            stop();
            setState("idle");
          }}
        >
          Stop camera
        </Button>
      ) : null}
    </div>
  );
}

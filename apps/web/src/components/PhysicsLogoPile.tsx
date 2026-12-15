// src/components/PhysicsLogoPile.tsx
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Ref, RefObject } from "react";
import { flushSync } from "react-dom";
import type { Logo } from "@slogodle/logos";
import { brand } from "../brands";
import { createLogoPileSimulation } from "../lib/physicsLogoPile";
import type { LogoPileSimulation } from "../lib/physicsLogoPile";
import { deviceFactor, pickRandom, pileLimit } from "../lib/pileLimit";
import { createTiltGravity } from "../lib/tiltGravity";
import { getStickerIconSrc } from "../lib/stickerIcons";
import styles from "./PhysicsLogoPile.module.css";

// WARNING: VITE_STICKER_LOGOS=false switches stickers off for any build that
// sees it, including `brand`. A .env copied from .env.example does this.
// The variable cannot turn stickers on: that is `stickerLogos` in the brand
// config (src/brands), which also controls the CSP.
const STICKER_LOGOS =
  brand.stickerLogos && import.meta.env.VITE_STICKER_LOGOS !== "false";

export interface PhysicsLogoPileHandle {
  /** Flings `count` copies of today's logo in from a random screen edge. */
  launchWin(count: number): void;
  /** Flings `count` random logos in from a random screen edge, purely visual. */
  addRandomLogos(count: number): void;
  /** Clears any launched (win or random) logos, leaving only the found ones. */
  resetToFound(): void;
}

interface PhysicsLogoPileProps {
  logo: Logo;
  foundLogos: { dayIndex: number; logo: Logo; count: number }[];
  bank: Logo[];
  /** The footer's real bar element — pieces rest on top of it, only across its actual width. */
  footerRef?: RefObject<HTMLDivElement | null>;
  ref?: Ref<PhysicsLogoPileHandle>;
}

interface PileSlot {
  slotKey: string;
  name: string;
  icon: string;
  aspect: number;
}

export function PhysicsLogoPile({
  logo,
  foundLogos,
  bank,
  footerRef,
  ref,
}: PhysicsLogoPileProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const elementRefs = useRef(new Map<string, HTMLDivElement>());
  const imgRefs = useRef(new Map<string, HTMLImageElement>());
  const simRef = useRef<LogoPileSimulation | null>(null);
  const launchBatchRef = useRef(0);

  // Snapshot of everything already found as of page load (across all days). Taken
  // once so a win during this session is only ever added via launchWin, never here.
  // On small screens a random selection of them is kept.
  const [initialSlots] = useState<PileSlot[]>(() =>
    pickRandom(
      foundLogos.flatMap((entry) =>
        Array.from({ length: entry.count }, (_, i) => ({
          aspect: entry.logo.aspect,
          icon: entry.logo.icon,
          name: entry.logo.name,
          slotKey: `found-${entry.dayIndex}#${i}`,
        })),
      ),
      pileLimit(window.innerWidth, window.innerHeight, deviceFactor()),
    ),
  );
  const [slots, setSlots] = useState(initialSlots);
  const slotsRef = useRef(initialSlots);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const simulation = createLogoPileSimulation({
      container,
      footerEl: footerRef?.current ?? null,
      getElement: (key) => elementRefs.current.get(key) ?? null,
      logos: initialSlots.map((slot) => ({
        key: slot.slotKey,
        aspect: slot.aspect,
      })),
      reducedMotion,
    });
    simRef.current = simulation;

    // Cosmetic: on touch devices, tilting the phone steers gravity. The first tap
    // enables it (iOS needs a user gesture to grant motion access).
    const tilt = reducedMotion
      ? null
      : createTiltGravity((x, y) => simulation.setGravity(x, y));
    const enableTilt = () => tilt?.enable();
    // "click", not "pointerdown": iOS only grants the motion permission prompt from a
    // completed tap.
    if (tilt) container.addEventListener("click", enableTilt);

    return () => {
      container.removeEventListener("click", enableTilt);
      tilt?.destroy();
      simRef.current = null;
      simulation.destroy();
    };
  }, [initialSlots]);

  // Mounts the new logos and flings them in, evicting those at the front of the list past the limit.
  function launch(sim: LogoPileSimulation, newSlots: PileSlot[]) {
    const side: "left" | "right" = Math.random() < 0.5 ? "left" : "right";
    const next = [...slotsRef.current, ...newSlots].slice(
      -pileLimit(window.innerWidth, window.innerHeight, deviceFactor()),
    );
    slotsRef.current = next;
    sim.removeAllExcept(next.map((s) => s.slotKey));
    // Elements must be mounted before the simulation can grab them.
    flushSync(() => setSlots(next));
    sim.launchFromSide(
      newSlots.map((s) => ({ key: s.slotKey, aspect: s.aspect })),
      side,
    );
  }

  useImperativeHandle(
    ref,
    () => ({
      addRandomLogos(count) {
        const sim = simRef.current;
        if (!sim || bank.length === 0) return;
        const batchId = launchBatchRef.current++;
        const newSlots: PileSlot[] = Array.from({ length: count }, (_, i) => {
          const random = bank[Math.floor(Math.random() * bank.length)];
          return {
            slotKey: `random-${batchId}-${i}`,
            name: random.name,
            icon: random.icon,
            aspect: random.aspect,
          };
        });
        launch(sim, newSlots);
      },
      launchWin(count) {
        const sim = simRef.current;
        if (!sim) return;
        const batchId = launchBatchRef.current++;
        const newSlots: PileSlot[] = Array.from({ length: count }, (_, i) => ({
          slotKey: `win-${batchId}-${i}`,
          name: logo.name,
          icon: logo.icon,
          aspect: logo.aspect,
        }));
        launch(sim, newSlots);
      },
      resetToFound() {
        const sim = simRef.current;
        if (!sim) return;
        const next = slotsRef.current.filter((s) =>
          s.slotKey.startsWith("found-"),
        );
        slotsRef.current = next;
        sim.removeAllExcept(next.map((s) => s.slotKey));
        setSlots(next);
      },
    }),
    [logo, bank],
  );

  return (
    <div className={styles.physicsPile} ref={containerRef} aria-hidden="true">
      {slots.map((slot) => (
        <div
          key={slot.slotKey}
          ref={(el) => {
            if (el) {
              elementRefs.current.set(slot.slotKey, el);
            } else {
              elementRefs.current.delete(slot.slotKey);
            }
          }}
          className={styles.physicsPileItem}
        >
          <div className={styles.physicsPileRotate} data-pile-rotate>
            <img
              ref={(el) => {
                if (el) {
                  imgRefs.current.set(slot.slotKey, el);
                  if (STICKER_LOGOS) {
                    getStickerIconSrc(slot.icon).then((src) => {
                      if (imgRefs.current.get(slot.slotKey) === el)
                        el.src = src;
                    });
                  }
                } else {
                  imgRefs.current.delete(slot.slotKey);
                }
              }}
              className={styles.physicsPileLogo}
              src={slot.icon}
              alt=""
              draggable={false}
            />
          </div>
          <span className={styles.physicsPileTooltip}>{slot.name}</span>
        </div>
      ))}
    </div>
  );
}

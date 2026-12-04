import * as THREE from 'three';
import type { Game } from './engine/game';
import { MoneyCounter, State } from './scripts/MoneyCounter';
import { GiveMoneyHobo, GiveMoneyJeff } from './scripts/GiveMoney';
import { CharacterController } from './engine/physics';

/**
 * Hooks for automated tests and for the recorded play-through (window.__game).
 */
export function installDebugApi(game: Game): void {
  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];

  (window as any).__game = {
    game,
    THREE,
    ready: () => !!game.camera,
    level: () => game.levelIndex,
    state() {
      const player = game.find('Player');
      const mc = player?.getComponent(MoneyCounter);
      const npcs = [...game.roots]
        .flatMap((r) => [...r.descendants()])
        .flatMap((go) => {
          const g = go.getComponent(GiveMoneyHobo) ?? go.getComponent(GiveMoneyJeff);
          if (!g || go.destroyed) return [];
          const p = go.transform.position;
          return [{ id: go.object.id, kind: g instanceof GiveMoneyHobo ? 'hobo' : 'jeff', hasMoney: g.hasMoney, hasConfidence: g.hasConfidence, dist: g.dist, pos: p.toArray() }];
        });
      const p = player?.transform.position;
      return {
        level: game.levelIndex,
        time: MoneyCounter.time,
        state: State[MoneyCounter.state],
        money: mc?.money,
        player: p?.toArray(),
        yaw: player ? new THREE.Euler().setFromQuaternion(player.object.quaternion, 'YXZ').y : 0,
        npcs,
      };
    },
    path(from: number[], to: number[]) {
      return game.navigation.path(new THREE.Vector3(...from), new THREE.Vector3(...to)).map((v) => v.toArray());
    },
    /**
     * Move the player (Unity coordinates) and set its yaw in degrees.
     */
    teleport(x: number, y: number, z: number, yaw?: number) {
      const player = game.find('Player')!;
      player.transform.position = new THREE.Vector3(x, y, z);
      const cc = player.getComponent(CharacterController)!;
      const c = cc.data.m_Center;
      cc.collider.setTranslation({ x: x + c.x, y: y + c.y, z: z + c.z });
      if (yaw !== undefined) player.object.quaternion.setFromEuler(new THREE.Euler(0, THREE.MathUtils.degToRad(yaw), 0));
    },
    /**
     * Mouse movement in original-game pixels, whatever the player's sensitivity setting.
     */
    mouse(dx: number, dy: number) {
      game.input.injectMouseDelta(dx / game.input.mouseScale, dy / game.input.mouseScale);
    },
    key(code: string, down: boolean) {
      game.input.setKey(code, down);
    },
    click(button: number) {
      game.input.click(button);
    },
    setManualClock(on: boolean) {
      game.manualClock = on;
    },
    advance(dt: number) {
      game.advance(dt);
    },
    startAudioCapture() {
      const ctx = game.listener.context;
      const dest = ctx.createMediaStreamDestination();
      game.listener.getInput().connect(dest);
      chunks = [];
      recorder = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192000 });
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.start(1000);
      return performance.timeOrigin + performance.now();
    },
    async stopAudioCapture(): Promise<string> {
      if (!recorder) return '';
      const done = new Promise((r) => (recorder!.onstop = r));
      recorder.stop();
      await done;
      const buf = new Uint8Array(await new Blob(chunks).arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    },
  };
}

/**
 * window.__rec: step the game one video frame at a time while the offline audio
 * context renders exactly the same span of time.
 */
export function installRecorder(game: Game, ctx: OfflineAudioContext): void {
  let frame = 0;
  let rendering: Promise<AudioBuffer> | null = null;
  // three.js ramps panner positions over the wall-clock frame time; use game time instead.
  let dt = 1 / 30;
  (game.listener as any)._timer.getDelta = () => dt;

  (window as any).__rec = {
    async frame(frameDt: number) {
      dt = frameDt;
      game.step(dt);
      frame++;
      const next = ctx.suspend(frame * dt);
      if (!rendering) rendering = ctx.startRendering();
      else ctx.resume();
      await next;
      return frame;
    },
    async finish(): Promise<string> {
      if (!rendering) return '';
      ctx.resume();
      const buffer = await rendering;
      const wav = encodeWav(buffer, Math.min(buffer.length, Math.round(frame * dt * buffer.sampleRate)));
      let s = '';
      for (let i = 0; i < wav.length; i += 0x8000) s += String.fromCharCode(...wav.subarray(i, i + 0x8000));
      return btoa(s);
    },
  };
}

function encodeWav(buffer: AudioBuffer, length: number): Uint8Array {
  const channels = buffer.numberOfChannels;
  const out = new DataView(new ArrayBuffer(44 + length * channels * 2));
  const str = (o: number, t: string) => [...t].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + length * channels * 2, true);
  str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, channels, true);
  out.setUint32(24, buffer.sampleRate, true);
  out.setUint32(28, buffer.sampleRate * channels * 2, true);
  out.setUint16(32, channels * 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, length * channels * 2, true);
  const data = [...Array(channels)].map((_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(out.buffer);
}

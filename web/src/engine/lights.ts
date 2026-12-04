import * as THREE from 'three';
import { Component, type Data } from './core';
import type { Game } from './game';
import { register } from './scene';

/**
 * Unity 4 legacy shaders double the light: diffuse * light * 2. three.js Lambert divides by PI.
 */
const UNITY_TO_THREE = 2 * Math.PI;

export class Light extends Component {
  type = this.data.m_Type as number;

  get color(): THREE.Color {
    const c = this.data.m_Color;
    return new THREE.Color(c.r, c.g, c.b);
  }

  awake(): void {
    this.game.lights.add(this);
  }

  onDestroy(): void {
    this.game.lights.remove(this);
  }
}

register('Light', (go, data) => new Light(go, data));

/**
 * Unity lights a few lights per pixel and the rest per vertex. Here a fixed pool of
 * three.js lights follows the lights nearest to the camera, which keeps shaders stable.
 */
export class LightManager {
  private ambient = new THREE.AmbientLight(0x333333, UNITY_TO_THREE);
  private unityLights: Light[] = [];
  private directional = new Map<Light, THREE.DirectionalLight>();
  private spots: THREE.SpotLight[] = [];
  private points: THREE.PointLight[] = [];

  constructor(
    private game: Game,
    private poolSize = 10,
  ) {
    game.scene.add(this.ambient);
    for (let i = 0; i < this.poolSize; i++) {
      const s = new THREE.SpotLight(0xffffff, 0, 1, 1, 1, 0);
      game.scene.add(s, s.target);
      this.spots.push(s);
      const p = new THREE.PointLight(0xffffff, 0, 1, 0);
      game.scene.add(p);
      this.points.push(p);
    }
  }

  reset(): void {
    this.unityLights = [];
    for (const d of this.directional.values()) d.removeFromParent();
    this.directional.clear();
  }

  applyRenderSettings(settings: Data): void {
    const a = settings.m_AmbientLight ?? { r: 0.2, g: 0.2, b: 0.2 };
    this.ambient.color.setRGB(a.r, a.g, a.b);
    const fog = settings.m_Fog;
    this.game.scene.fog = fog ? new THREE.FogExp2(new THREE.Color(settings.m_FogColor.r, settings.m_FogColor.g, settings.m_FogColor.b), settings.m_FogDensity) : null;
  }

  add(light: Light): void {
    this.unityLights.push(light);
    if (light.type === 1) {
      const d = new THREE.DirectionalLight(light.color, light.data.m_Intensity * UNITY_TO_THREE);
      const shadows = light.data.m_Shadows?.m_Type ?? 0;
      if (shadows > 0) {
        d.castShadow = true;
        d.shadow.mapSize.set(2048, 2048);
        d.shadow.camera.left = d.shadow.camera.bottom = -60;
        d.shadow.camera.right = d.shadow.camera.top = 60;
        d.shadow.camera.far = 400;
        d.shadow.bias = -0.0005;
        this.game.renderer.shadowMap.enabled = true;
        this.game.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      }
      this.game.scene.add(d, d.target);
      this.directional.set(light, d);
    }
  }

  remove(light: Light): void {
    this.unityLights.splice(this.unityLights.indexOf(light), 1);
    this.directional.get(light)?.removeFromParent();
    this.directional.delete(light);
  }

  update(camera: THREE.Camera): void {
    const camPos = camera.getWorldPosition(new THREE.Vector3());
    const pos = new THREE.Vector3();
    const target = new THREE.Vector3();
    const active = (l: Light) => l.enabled && l.gameObject.activeInHierarchy && !l.gameObject.destroyed;

    for (const [l, d] of this.directional) {
      d.visible = active(l);
      const obj = l.gameObject.object;
      obj.getWorldPosition(pos);
      target.set(0, 0, 1).applyMatrix4(obj.matrixWorld);
      // Directional light rays travel along the object's forward axis.
      d.position.copy(camPos).sub(target.sub(pos).normalize().multiplyScalar(150));
      d.target.position.copy(camPos);
      d.target.updateMatrixWorld();
    }

    const near = (type: number) =>
      this.unityLights
        .filter((l) => l.type === type && active(l))
        .map((l) => ({ l, d: l.gameObject.object.getWorldPosition(new THREE.Vector3()).distanceTo(camPos) - l.data.m_Range }))
        .sort((a, b) => a.d - b.d)
        .slice(0, this.poolSize)
        .map((e) => e.l);

    const spots = near(0);
    this.spots.forEach((s, i) => {
      const l = spots[i];
      if (!l) return void (s.intensity = 0);
      const obj = l.gameObject.object;
      obj.getWorldPosition(s.position);
      s.target.position.set(0, 0, 1).applyMatrix4(obj.matrixWorld);
      s.target.updateMatrixWorld();
      s.color.copy(l.color);
      s.intensity = l.data.m_Intensity * UNITY_TO_THREE;
      s.distance = l.data.m_Range;
      s.angle = THREE.MathUtils.degToRad(l.data.m_SpotAngle / 2);
      s.penumbra = 0.8;
    });

    const points = near(2);
    this.points.forEach((p, i) => {
      const l = points[i];
      if (!l) return void (p.intensity = 0);
      l.gameObject.object.getWorldPosition(p.position);
      p.color.copy(l.color);
      p.intensity = l.data.m_Intensity * UNITY_TO_THREE;
      p.distance = l.data.m_Range;
    });
  }
}

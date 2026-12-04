import * as THREE from 'three';
import { AudioSource, Animation } from '../engine/components';
import { Component, type GameObject } from '../engine/core';
import { CharacterController } from '../engine/physics';
import { register } from '../engine/scene';

/**
 * Port of the Standard Assets MouseLook.cs.
 */
export class MouseLook extends Component {
  axes: number = this.data.axes;
  sensitivityX: number = this.data.sensitivityX;
  sensitivityY: number = this.data.sensitivityY;
  minimumY: number = this.data.minimumY;
  maximumY: number = this.data.maximumY;
  rotationY = 0;

  update(): void {
    const input = this.game.input;
    const o = this.gameObject.object;
    if (this.axes === 1) {
      this.transform.rotateY(input.getAxis('Mouse X') * this.sensitivityX);
    } else {
      this.rotationY += input.getAxis('Mouse Y') * this.sensitivityY;
      this.rotationY = THREE.MathUtils.clamp(this.rotationY, this.minimumY, this.maximumY);
      const e = new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ');
      o.quaternion.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(-this.rotationY), e.y, 0, 'YXZ'));
    }
  }
}

/**
 * Port of FPSInputController.js and CharacterMotor.js (walking, gravity, jumping).
 */
export class CharacterMotor extends Component {
  movement = this.data.movement;
  jumping = this.data.jumping;
  controller!: CharacterController;
  inputMoveDirection = new THREE.Vector3();
  inputJump = false;
  velocity = new THREE.Vector3();
  grounded = true;
  jumpingActive = false;
  holdingJumpButton = false;
  lastStartTime = 0;
  lastButtonDownTime = -100;

  awake(): void {
    this.controller = this.getComponent(CharacterController)!;
  }

  update(dt: number): void {
    // FPSInputController.js
    const input = this.game.input;
    const dir = new THREE.Vector3(input.getAxis('Horizontal'), 0, input.getAxis('Vertical'));
    if (dir.lengthSq() > 0) {
      let len = dir.length();
      dir.divideScalar(len);
      len = Math.min(1, len);
      len = len * len;
      dir.multiplyScalar(len);
    }
    this.inputMoveDirection = this.transform.transformDirection(dir);
    this.inputJump = input.getButton('Jump');
    this.updateFunction(dt);
  }

  private desiredHorizontalVelocity(): THREE.Vector3 {
    const local = this.inputMoveDirection.clone().applyQuaternion(this.transform.rotation.invert());
    const max = this.maxSpeedInDirection(local);
    return this.transform.transformDirection(local.multiplyScalar(max));
  }

  private maxSpeedInDirection(dir: THREE.Vector3): number {
    if (dir.lengthSq() === 0) return 0;
    const m = this.movement;
    const zAxisEllipseMultiplier = (dir.z > 0 ? m.maxForwardSpeed : m.maxBackwardsSpeed) / m.maxSidewaysSpeed;
    const temp = new THREE.Vector3(dir.x, 0, dir.z / zAxisEllipseMultiplier).normalize();
    const length = new THREE.Vector3(temp.x, 0, temp.z * zAxisEllipseMultiplier).length() * m.maxSidewaysSpeed;
    return length;
  }

  private updateFunction(dt: number): void {
    const m = this.movement;
    const velocity = this.velocity.clone();

    // ApplyInputVelocityChange
    const desired = this.desiredHorizontalVelocity();
    const maxChange = (this.grounded ? m.maxGroundAcceleration : m.maxAirAcceleration) * dt;
    const change = desired.sub(new THREE.Vector3(velocity.x, 0, velocity.z));
    if (change.length() > maxChange) change.setLength(maxChange);
    velocity.add(change);
    if (this.grounded) velocity.y = Math.min(velocity.y, 0);

    // ApplyGravityAndJumping
    const time = this.game.time;
    if (!this.inputJump) {
      this.holdingJumpButton = false;
      this.lastButtonDownTime = -100;
    }
    if (this.inputJump && this.lastButtonDownTime < 0) this.lastButtonDownTime = time;
    if (this.grounded) velocity.y = Math.min(0, velocity.y) - m.gravity * dt;
    else {
      velocity.y = this.velocity.y - m.gravity * dt;
      if (this.jumpingActive && this.holdingJumpButton) {
        if (time < this.lastStartTime + this.jumping.extraHeight / this.jumpSpeed(this.jumping.baseHeight)) {
          velocity.y += m.gravity * dt;
        }
      }
      velocity.y = Math.max(velocity.y, -m.maxFallSpeed);
    }
    if (this.grounded && this.jumping.enabled && time - this.lastButtonDownTime < 0.2) {
      this.grounded = false;
      this.jumpingActive = true;
      this.lastStartTime = time;
      this.lastButtonDownTime = -100;
      this.holdingJumpButton = true;
      velocity.y = this.jumpSpeed(this.jumping.baseHeight);
    }

    this.controller.move(velocity.clone().multiplyScalar(dt));
    this.velocity.copy(velocity);
    const wasGrounded = this.grounded;
    this.grounded = this.controller.isGrounded && velocity.y <= 0;
    if (this.grounded) {
      this.velocity.y = 0;
      if (!wasGrounded) this.jumpingActive = false;
    }
  }

  private jumpSpeed(targetJumpHeight: number): number {
    return Math.sqrt(2 * targetJumpHeight * this.movement.gravity);
  }
}

/**
 * Port of GrabAnimation.cs (left hand) and FlipOffAnimatIon.cs (right hand).
 */
class ArmAnimation extends Component {
  sound!: AudioSource;
  player!: GameObject;
  animation!: Animation;

  constructor(
    go: GameObject,
    data: any,
    private button: number,
    private sourceIndex: number,
    private clip: string,
  ) {
    super(go, data);
  }

  start(): void {
    this.player = this.game.find('Player')!;
    this.sound = this.player.getComponents(AudioSource)[this.sourceIndex];
    this.animation = this.getComponent(Animation)!;
  }

  update(): void {
    if (this.game.input.getMouseButtonDown(this.button)) {
      if (this.button === 0) this.game.input.lockCursor = true;
      if (!this.animation.isPlaying) this.sound.play();
      this.animation.play(this.clip);
    }
  }
}

register('MouseLook', (go, d) => new MouseLook(go, d));
register('CharacterMotor', (go, d) => new CharacterMotor(go, d));
register('GrabAnimation', (go, d) => new ArmAnimation(go, d, 0, 1, 'Grab'));
register('FlipOffAnimatIon', (go, d) => new ArmAnimation(go, d, 1, 0, 'MiddleFinger'));

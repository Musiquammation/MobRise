import * as THREE from "three";
import { Entity } from "../Entity";
import type { Game } from "../Game";
import { audio } from "../../audio/audio";

/**
 * - run:    in the crowd (moved by crowdPhysics: attraction + collisions)
 * - fall:   fell into a hole / off the track
 * - gather: walks to the cannon at the end of the level (crowdPhysics too)
 * - flying: shot by the cannon
 * - dying:  death animation
 */
export type PlayerState = "run" | "fall" | "gather" | "flying" | "dying";

export const GRAVITY = -24;
/** Duration of the death animation. */
const DEATH_TIME = 0.45;
/** Invulnerability after a shield breaks (so the same hazard does not hit twice). */
const SHIELD_GRACE = 1;

export class Player extends Entity {
	state: PlayerState = "run";
	/** While in the crowd: velocity relative to the crowd (x/z only). */
	readonly velocity = new THREE.Vector3();
	/** Used by crowdPhysics. */
	readonly prev = new THREE.Vector3();
	/** Opponent aimed at during a fight (crowdPhysics pulls toward it). */
	target: THREE.Vector3 | null = null;
	/** On blinking spikes: cannot move sideways (crowdPhysics). */
	lockX = false;
	/** Own walls set by the pistons each step (crowdPhysics). */
	wallMin = -Infinity;
	wallMax = Infinity;
	/** Sideways throw of a piston (units/s), decays (Game). */
	kickX = 0;
	/** Facing angle around Y (0 = running direction). */
	yaw = 0;
	/** Tumble angle while flying. */
	spin = 0;
	/** Render scale (shrinks while dying). */
	scale = 1;
	private deathTime = 0;
	/** Absorbs the next hit (skin ability). */
	shield = false;
	/** Seconds of invulnerability left after a shield broke. */
	grace = 0;
	/** The automatic jump is available (recharged on the ground). */
	private hopReady = false;
	/** In the air because of the automatic jump (no tumble). */
	private hopping = false;
	/** Random animation phase so the crowd does not bob in sync. */
	readonly animPhase = Math.random() * Math.PI * 2;

	constructor(x: number, y: number, z: number) {
		super();
		this.position.set(x, y, z);
		this.hitboxHalf.set(0.2, 0.5, 0.2);
		this.hitboxOffset.set(0, 0.5, 0);
	}

	getObject() {
		return null; // rendered by PlayerRenderer (instancing)
	}

	frame(game: Game, dt: number) {
		switch (this.state) {
		case "run": return this.run(game, dt);
		case "fall": return this.fall(game, dt);
		case "gather": return this.gather(game, dt);
		case "flying": return this.fly(game, dt);
		case "dying": return this.dying(dt);
		}
	}

	shoot(from: THREE.Vector3, velocity: THREE.Vector3) {
		this.state = "flying";
		this.position.copy(from);
		this.velocity.copy(velocity);
		this.hitboxHalf.set(0.35, 0.45, 0.35);
		this.hitboxOffset.set(0, 0.3, 0);
	}

	/** Plays the death animation (pushed by `v`, shrinks), then removes the player. */
	die(vx: number, vy: number, vz: number) {
		if (this.state === "dying") return;
		this.state = "dying";
		this.deathTime = 0;
		this.velocity.set(vx, vy, vz);
		// Lower and lower along a burst of deaths.
		audio.enqueue("pop", b => 1 - 0.3 * b, { detune: 0.08 });
	}

	/**
	 * A lethal hit: breaks the shield if any, otherwise dies.
	 * Returns true when the player died.
	 */
	hurt(vx: number, vy: number, vz: number): boolean {
		if (this.grace > 0) return false;
		if (this.shield) {
			this.shield = false;
			this.grace = SHIELD_GRACE;
			audio.play("shield");
			// Small hop to show the shield popped.
			if (this.state === "run" && this.position.y <= 0.05) {
				this.velocity.y = 4;
				this.position.y = 0.06;
			}
			return false;
		}
		this.die(vx, vy, vz);
		return true;
	}

	/** Throws the player in the air (jump pads). velocity.y is unused by crowdPhysics. */
	jump(power: number) {
		if (this.state !== "run" || this.position.y > 0.05) return;
		this.velocity.y = power;
		this.position.y = 0.06;
		audio.play("jump");
	}

	isAirborne(): boolean {
		return this.position.y > 0;
	}

	private run(game: Game, dt: number) {
		if (this.grace > 0) this.grace = Math.max(0, this.grace - dt);
		// Moved by crowdPhysics: only look where it is going (or at the aimed enemy).
		if (this.target) this.turnToward(this.target.x - this.position.x, this.target.z - this.position.z, dt);
		else this.turnToward(this.velocity.x, this.velocity.z - game.speed, dt);

		const supported = game.isSupported(this.position.x, this.position.z);
		// The ground ends: jump by themselves (skin ability).
		if (!supported && this.position.y <= 0 && this.hopReady && game.abilities.hop > 0) {
			this.hopReady = false;
			this.velocity.y = game.abilities.hop;
			this.position.y = 0.01;
			this.hopping = true;
		}

		if (this.position.y > 0) {
			// The lighter gravity of the skin only lengthens its own jump, not the
			// jump pads (their distance depends on the run speed only).
			this.velocity.y += GRAVITY * (this.hopping ? game.abilities.gravity : 1) * dt;
			this.position.y += this.velocity.y * dt;
			if (!this.hopping) this.spin = Math.min(0.5, this.spin + dt * 2);
			if (this.position.y > 0) return;
			this.position.y = 0;
			this.velocity.y = 0;
			this.spin = 0;
			this.hopping = false;
		}

		if (supported) {
			this.hopReady = true;
		} else {
			this.state = "fall";
			this.velocity.set(0, Math.min(0, this.velocity.y), -game.speed * 0.5);
			game.markCrowdDirty();
		}
	}

	private fall(_game: Game, dt: number) {
		this.velocity.y += GRAVITY * 1.4 * dt;
		this.position.addScaledVector(this.velocity, dt);
		this.spin += dt * 4;
		if (this.position.y < -10) this.kill();
	}

	private dying(dt: number) {
		this.deathTime += dt;
		this.velocity.y += GRAVITY * dt;
		this.position.addScaledVector(this.velocity, dt);
		if (this.position.y < 0 && this.velocity.y < 0) {
			this.position.y = 0;
			this.velocity.set(this.velocity.x * 0.5, 0, this.velocity.z * 0.5);
		}
		this.spin = Math.min(Math.PI / 2, this.spin + dt * 8);
		this.scale = Math.max(0, 1 - (this.deathTime / DEATH_TIME) ** 2);
		if (this.deathTime >= DEATH_TIME) this.kill();
	}

	private gather(game: Game, dt: number) {
		// Moved by crowdPhysics toward the entry of the cannon (at its back): faces it.
		const entry = game.cannon.entry;
		this.turnToward(entry.x - this.position.x, entry.z - this.position.z, dt);
	}

	/** Smoothly turns toward the direction (dx, dz) when moving. */
	private turnToward(dx: number, dz: number, dt: number) {
		if (dx * dx + dz * dz < 0.25) return;
		let diff = Math.atan2(-dx, -dz) - this.yaw;
		diff = Math.atan2(Math.sin(diff), Math.cos(diff));
		this.yaw += diff * (1 - Math.exp(-10 * dt));
	}

	private fly(game: Game, dt: number) {
		this.velocity.y += GRAVITY * dt;
		this.position.addScaledVector(this.velocity, dt);
		this.spin += dt * 12;
		if (this.position.y < -6 || this.position.z < game.boxCenter.z - 12) {
			game.onMiss();
			this.kill();
		}
	}
}

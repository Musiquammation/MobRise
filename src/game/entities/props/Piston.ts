import * as THREE from "three";
import { Entity } from "../../Entity";
import type { Game } from "../../Game";
import type { Player } from "../Player";

/** Half width of a player (same as Game.PLAYER_HALF). */
const PLAYER_HALF = 0.22;
const PLATE_THICKNESS = 0.35;
const PLATE_HEIGHT = 1.2;
/** Gap between the track edge and the housing. */
const HOUSING_OUT = 0.6;
/** Default cycle (s) and its parts: punch, hold until, back until (fractions of the cycle). */
const DEFAULT_PERIOD = 1.6;
const PUNCH_TIME = 0.07;
const HOLD_UNTIL = 0.4;
const BACK_UNTIL = 0.65;
/** Max sideways speed given to a player entering the plate area from behind (units/s). */
const PUSH_SPEED = 40;
/** Sideways speed given to the players hit by the punch (units/s, decays in Game). */
const EJECT_SPEED = 14;
/** Beyond this distance from the crowd, the piston is hidden and not animated. */
const ACTIVE_RANGE = 140;

/**
 * Piston on a side of the track: a long plate that punches the crowd toward
 * the other side, squeezing it into a line (to cross narrow bridges) and
 * throwing the players it hits sideways. It never kills by itself, but the
 * throw can send players into a hole.
 *
 * Cycle: a very quick punch, a hold, a slower return, a rest.
 */
export class Piston extends Entity {
	private readonly object = new THREE.Group();
	private readonly plate = new THREE.Group();
	private readonly rods: THREE.Mesh[] = [];
	private readonly disposables: { dispose(): void }[] = [];
	/** World z range of the plate. */
	private readonly zMin: number;
	private readonly zMax: number;
	/** Track edge on the piston's side (x). */
	private readonly edge: number;
	/** Extension in [0, 1], and at the previous frame. */
	private ext = 0;
	private prevExt = 0;

	constructor(
		z: number,
		depth: number,
		/** -1 = left side (pushes toward +x), 1 = right side. */
		private readonly side: -1 | 1,
		/** How far the plate goes into the track when extended. */
		private readonly reach: number,
		trackWidth: number,
		private readonly period = DEFAULT_PERIOD,
		private readonly offset = 0,
	) {
		super();
		this.zMax = -z;
		this.zMin = -z - depth;
		this.edge = side * trackWidth / 2;
		this.position.set(this.edge + side * HOUSING_OUT, 0, -z - depth / 2);

		const metal = new THREE.MeshStandardMaterial({ color: "#475569", metalness: 0.5, roughness: 0.5 });
		const plateMat = new THREE.MeshStandardMaterial({ color: "#94a3b8", metalness: 0.4, roughness: 0.45 });
		const stripeMat = new THREE.MeshStandardMaterial({ color: "#facc15", roughness: 0.6 });
		const rodMat = new THREE.MeshStandardMaterial({ color: "#cbd5e1", metalness: 0.8, roughness: 0.25 });
		const housingGeo = new THREE.BoxGeometry(0.7, PLATE_HEIGHT + 0.2, depth).translate(0, (PLATE_HEIGHT + 0.2) / 2, 0);
		const plateGeo = new THREE.BoxGeometry(PLATE_THICKNESS, PLATE_HEIGHT, depth).translate(0, PLATE_HEIGHT / 2, 0);
		const stripeGeo = new THREE.BoxGeometry(0.04, 0.22, depth * 0.98).translate(0, PLATE_HEIGHT * 0.55, 0);
		// Unit long rod along x, scaled to the extension.
		const rodGeo = new THREE.CylinderGeometry(0.09, 0.09, 1, 8).rotateZ(Math.PI / 2).translate(-0.5 * side, 0, 0);
		this.disposables.push(metal, plateMat, stripeMat, rodMat, housingGeo, plateGeo, stripeGeo, rodGeo);

		this.object.add(new THREE.Mesh(housingGeo, metal));
		const stripe = new THREE.Mesh(stripeGeo, stripeMat);
		// On the face that pushes (toward the middle of the track).
		stripe.position.x = -side * (PLATE_THICKNESS / 2 + 0.02);
		this.plate.add(new THREE.Mesh(plateGeo, plateMat), stripe);
		this.object.add(this.plate);
		const count = Math.max(2, Math.round(depth / 3));
		for (let i = 0; i < count; i++) {
			const rod = new THREE.Mesh(rodGeo, rodMat);
			rod.position.set(0, PLATE_HEIGHT / 2, -depth / 2 + depth * (i + 0.5) / count);
			this.rods.push(rod);
			this.object.add(rod);
		}
		this.place();
	}

	getObject() {
		return this.object;
	}

	/** x of the pushing face of the plate. */
	private faceX(): number {
		return this.edge - this.side * this.ext * this.reach;
	}

	frame(game: Game) {
		// Extension of the next physics step (the pistons are constrained before the entities move).
		this.object.visible = Math.abs(this.position.z - game.crowdCenter().z) < ACTIVE_RANGE;
	}

	/** Extension at time t: very quick punch, hold, slower return, rest. */
	private extensionAt(t: number): number {
		const p = this.period;
		const u = ((t / p + this.offset) % 1 + 1) % 1;
		const punch = PUNCH_TIME / p;
		return u < punch ? u / punch
			: u < HOLD_UNTIL ? 1
			: u < BACK_UNTIL ? 1 - (u - HOLD_UNTIL) / (BACK_UNTIL - HOLD_UNTIL)
			: 0;
	}

	/**
	 * Moves the plate to time t and narrows the x range of the players beside
	 * it (crowdPhysics walls). Players hit by the punch move with the plate and
	 * are thrown sideways; a player coming from behind is moved aside at
	 * PUSH_SPEED, not teleported.
	 */
	constrain(players: readonly Player[], t: number, dt: number) {
		this.prevExt = this.ext;
		this.ext = this.extensionAt(t);
		if (this.ext <= 0) return;
		const face = this.faceX();
		const moved = Math.max(0, this.ext - this.prevExt) * this.reach;
		const punching = moved > 0;
		for (const p of players) {
			const z = p.position.z;
			if (z > this.zMax + PLAYER_HALF || z < this.zMin - PLAYER_HALF) continue;
			// Inside the plate: carried by its movement (or by PUSH_SPEED, whichever is more).
			const step = Math.max(moved, PUSH_SPEED * dt);
			if (this.side < 0) {
				const inside = p.position.x < face + PLAYER_HALF;
				const wall = Math.min(face + PLAYER_HALF, p.position.x + step);
				p.wallMin = Math.max(p.wallMin, wall);
				if (inside && punching) p.kickX = Math.max(p.kickX, EJECT_SPEED);
			} else {
				const inside = p.position.x > face - PLAYER_HALF;
				const wall = Math.max(face - PLAYER_HALF, p.position.x - step);
				p.wallMax = Math.min(p.wallMax, wall);
				if (inside && punching) p.kickX = Math.min(p.kickX, -EJECT_SPEED);
			}
		}
	}

	private place() {
		const face = this.faceX();
		// Plate center, relative to the housing.
		const plateX = face + this.side * PLATE_THICKNESS / 2 - this.position.x;
		this.plate.position.x = plateX;
		const len = Math.max(0.01, Math.abs(plateX));
		for (const rod of this.rods) rod.scale.x = len;
	}

	update() {
		super.update();
		this.place();
	}

	dispose() {
		for (const d of this.disposables) d.dispose();
	}
}

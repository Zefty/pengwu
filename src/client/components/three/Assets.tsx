import { useGLTF } from "@react-three/drei";
import { useLayoutEffect, useRef } from "react";
import * as THREE from "three";
import { computeFootprint, type Footprint, type WaterLevel } from "./Water";

/** Material name of the translucent "sea" disc baked into the model. */
const MODEL_WATER_MATERIAL = "blinn3SG.004";

/**
 * Ice that sinks into the sea: below the waterline it turns aqua and then
 * fades into the deep, so the berg reads as floating rather than hovering.
 */
function createIceMaterial(level: WaterLevel) {
	const material = new THREE.MeshStandardMaterial({
		color: new THREE.Color(0.82, 0.88, 0.98),
		roughness: 0.55,
		emissive: new THREE.Color(0.02, 0.035, 0.08),
	});
	material.userData.ice = true;
	material.onBeforeCompile = (shader) => {
		shader.uniforms.uWaterY = level.y;
		shader.uniforms.uWaterFade = level.fade;
		shader.uniforms.uWaterTime = level.time;
		shader.vertexShader = shader.vertexShader
			.replace(
				"#include <common>",
				"#include <common>\nvarying vec3 vWaterWorld;",
			)
			.replace(
				"#include <project_vertex>",
				"#include <project_vertex>\nvWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				"#include <common>",
				"#include <common>\nuniform float uWaterY;\nuniform float uWaterFade;\nuniform float uWaterTime;\nvarying vec3 vWaterWorld;",
			)
			.replace(
				"#include <dithering_fragment>",
				`#include <dithering_fragment>
				float underwater = uWaterY - vWaterWorld.y;
				if (underwater > -0.02 * uWaterFade) {
					// Light rippling across the ice just below the surface.
					float ripple = sin(vWaterWorld.x * 7.0 / uWaterFade + uWaterTime * 1.3)
						* sin(vWaterWorld.z * 6.0 / uWaterFade - uWaterTime * 0.9);
					vec3 shallow = gl_FragColor.rgb * vec3(0.3, 0.56, 0.76)
						+ vec3(0.07, 0.15, 0.2) * ripple * ripple;
					float k = smoothstep(-0.02 * uWaterFade, uWaterFade, underwater);
					gl_FragColor.rgb = mix(gl_FragColor.rgb, shallow, smoothstep(-0.02, 0.06, underwater / uWaterFade));
					gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.07, 0.09, 0.21), k * k * (3.0 - 2.0 * k));
				}`,
			);
	};
	return material;
}

export function IceBerg({
	baseRotation = [0, 0, 0],
	waterY,
	level,
	onFootprint,
	onSurface,
}: {
	baseRotation?: [number, number, number];
	/** height of the sea in the parent's space */
	waterY: number;
	level: WaterLevel;
	onFootprint: (footprint: Footprint | null) => void;
	/** called with the settled berg, for things that stand on it */
	onSurface?: (berg: THREE.Object3D) => void;
}) {
	const gltf = useGLTF("/iceberg/iceberg.gltf");
	const ref = useRef<THREE.Group>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: computed once per model; the callback is a state setter
	useLayoutEffect(() => {
		const group = ref.current;
		const space = group?.parent;
		if (!group || !space) return;

		// The model ships with a disc of water around the berg; the scene
		// draws its own sea, so hide that disc and swap in the sinking ice.
		const ice: THREE.Mesh[] = [];
		gltf.scene.traverse((object) => {
			if (!(object instanceof THREE.Mesh)) return;
			if (object.userData.water) return;
			if (object.material.name === MODEL_WATER_MATERIAL) {
				object.visible = false;
				object.userData.water = true;
				return;
			}
			const previous = object.material as THREE.Material;
			object.material = createIceMaterial(level);
			if (previous.userData.ice) previous.dispose();
			// The penguin's shadow lands on the ice.
			object.receiveShadow = true;
			ice.push(object);
		});

		// Small floes in the model sit above sea level; settle them so most
		// of each one is underwater, like real ice.
		space.updateWorldMatrix(true, false);
		const toSpace = space.matrixWorld.clone().invert();
		const main = ice.reduce((a, b) =>
			b.geometry.getAttribute("position").count >
			a.geometry.getAttribute("position").count
				? b
				: a,
		);
		for (const mesh of ice) {
			if (mesh === main || mesh.userData.settled || !mesh.parent) continue;
			mesh.updateWorldMatrix(true, false);
			const box = new THREE.Box3().setFromBufferAttribute(
				mesh.geometry.getAttribute("position") as THREE.BufferAttribute,
			);
			box.applyMatrix4(
				new THREE.Matrix4().multiplyMatrices(toSpace, mesh.matrixWorld),
			);
			const height = box.max.y - box.min.y;
			const dy = waterY + height * 0.3 - box.max.y;
			// Convert the vertical shift into the mesh's parent space.
			const parentToSpace = new THREE.Matrix4().multiplyMatrices(
				toSpace,
				mesh.parent.matrixWorld,
			);
			const inverse = parentToSpace.clone().invert();
			const from = new THREE.Vector3().applyMatrix4(inverse);
			const to = new THREE.Vector3(0, dy, 0).applyMatrix4(inverse);
			mesh.position.add(to.sub(from));
			mesh.userData.settled = true;
		}

		onFootprint(computeFootprint(group, space, waterY));
		onSurface?.(group);
	}, [gltf, waterY]);

	return (
		<group ref={ref} rotation={baseRotation}>
			<primitive object={gltf.scene} scale={0.2} />
		</group>
	);
}

useGLTF.preload("/iceberg/iceberg.gltf");

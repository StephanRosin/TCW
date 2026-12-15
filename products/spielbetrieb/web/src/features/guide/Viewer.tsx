import { useEffect, useState, useRef, type ComponentRef, type KeyboardEvent } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei/core/OrbitControls.js";
import { Vector3 } from "three";
import { Geometry } from "./Geometry.js";
import type { SceneProps } from "./model.js";
import { useCopy } from "./copy.js";

export default function Viewer(props: SceneProps & { interacted: boolean }) {
  const { t } = useCopy();
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const [motion, setMotion] = useState(() => !matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [idle, setIdle] = useState(true);
  const stop = () => setIdle(false);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setMotion(!query.matches);
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  const court = props.scene === 5;
  const size = props.scene === 2 ? 5.6 : 9.5;
  function preset(index: number) {
    const control = controls.current;
    if (!control) return;
    control.reset();
    if (index === -1) return;
    const positions = court
      ? [
          [-1, 0.18, 0],
          [0, 0, 1],
          [0, 1, 0.001],
        ]
      : [
          [0, 0, 1],
          [0, -1, 0.001],
          [0.6, 0.55, 1],
        ];
    control.object.position
      .set(...(positions[index] as [number, number, number]))
      .normalize()
      .multiplyScalar(size);
    control.update();
  }
  function zoom(factor: number) {
    const c = controls.current;
    if (!c) return;
    c.object.position.sub(c.target).multiplyScalar(factor).add(c.target);
    c.update();
  }
  function keys(event: KeyboardEvent) {
    const dir = event.key;
    if (!dir.startsWith("Arrow") || !controls.current) return;
    event.preventDefault();
    stop();
    const c = controls.current;
    const x = Number(dir === "ArrowRight") - Number(dir === "ArrowLeft"),
      y = Number(dir === "ArrowUp") - Number(dir === "ArrowDown");
    if (event.shiftKey) {
      const delta = new Vector3(x, y, 0)
        .applyQuaternion(c.object.quaternion)
        .multiplyScalar(c.getDistance() * 0.04);
      c.target.add(delta);
      c.object.position.add(delta);
    } else {
      if (x) c.setAzimuthalAngle(c.getAzimuthalAngle() + x * 0.14);
      if (y) c.setPolarAngle(c.getPolarAngle() - y * 0.14);
    }
    c.update();
  }
  return (
    <div onPointerDown={stop} onWheel={stop} onKeyDown={stop}>
      <div
        className="rg-canvas"
        role="group"
        tabIndex={0}
        aria-label={t.scenes.split(",")[props.scene] + " · " + t.controls}
        onKeyDown={keys}
      >
        <Canvas
          camera={{ position: [0, 0, size], fov: 44, near: 0.02, far: 80 }}
          dpr={[1, 1.6]}
          gl={{ antialias: true, alpha: true }}
        >
          <ambientLight intensity={1.4} />
          <directionalLight position={[2, 4, 7]} intensity={2} />
          <directionalLight position={[-4, -3, -5]} intensity={1.6} />
          <Geometry {...props} play={motion} />
          <OrbitControls
            ref={controls}
            enableDamping={motion}
            minDistance={0.45}
            maxDistance={22}
            autoRotate={!props.interacted && idle && motion}
            autoRotateSpeed={0.55}
          />
        </Canvas>
      </div>
      <div className="rg-camera">
        <button aria-label={t.zoomIn} onClick={() => zoom(0.78)}>
          +
        </button>
        <button aria-label={t.zoomOut} onClick={() => zoom(1 / 0.78)}>
          −
        </button>
        {(court ? t.courtViews : t.views).split(",").map((title, i) => (
          <button key={title} onClick={() => preset(i)}>
            {title}
          </button>
        ))}
        <button aria-label={t.reset} title={t.reset} onClick={() => preset(-1)}>
          ↺
        </button>
        <button onClick={() => setMotion(!motion)}>{motion ? t.pause : t.play}</button>
      </div>
      <small>{t.controls}</small>
    </div>
  );
}

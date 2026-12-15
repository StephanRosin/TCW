import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  CylinderGeometry,
  CatmullRomCurve3,
  DoubleSide,
  Quaternion,
  Vector3,
  Matrix4,
  type Group,
  type InstancedMesh,
} from "three";
import { addWeight, customise, flight, frames, patterns, type SceneProps } from "./model.js";
import strings from "./data/strings.json";
type Point = [number, number, number];
const coral = "#ff754e",
  blue = "#72bcff",
  silver = "#cfdeee",
  green = "#d5ef49";
type Props = SceneProps & { play: boolean };
function Rod({ a, b, r, color, sides = 10 }: { a: Point; b: Point; r: number; color: string; sides?: number }) {
  const delta = new Vector3(...b).sub(new Vector3(...a));
  const centre = new Vector3(...a).addScaledVector(delta, 0.5);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), delta.clone().normalize());
  return (
    <mesh position={centre} quaternion={q}>
      <cylinderGeometry args={[r, r, delta.length(), sides]} />
      <meshStandardMaterial color={color} />
    </mesh>
  );
}
function Ball({ r = 0.32 }) {
  return (
    <group>
      <mesh>
        <sphereGeometry args={[r, 32, 24]} />
        <meshStandardMaterial color={green} roughness={0.97} />
      </mesh>
      {[-1, 1].map((k) => (
        <mesh key={k} position={[0, k * r * 0.58, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[r * 0.815, 0.025 * r, 6, 32]} />
          <meshStandardMaterial color="white" />
        </mesh>
      ))}
    </group>
  );
}
function Bed({
  rx,
  ry,
  m,
  c,
  impact,
  play,
  tension,
}: {
  rx: number;
  ry: number;
  m: number;
  c: number;
  impact: boolean;
  play: boolean;
  tension: number;
}) {
  const ref = useRef<InstancedMesh>(null);
  const ball = useRef<Group>(null);
  const time = useRef(1.5);
  const sections = impact ? 12 : 1;
  const work = useMemo(
    () => ({
      matrix: new Matrix4(),
      direction: new Vector3(),
      unit: new Vector3(0, 1, 0),
      rotation: new Quaternion(),
      scale: new Vector3(),
      a: new Vector3(),
      b: new Vector3(),
    }),
    [],
  );
  const rows = useMemo(
    () =>
      [m, c].flatMap((count, axis) =>
        Array.from({ length: count }, (_, i) => {
          const offset = (((i + 0.5) * 2) / count - 1) * 0.95;
          return { axis, offset, span: Math.sqrt(1 - offset ** 2) };
        }),
      ),
    [m, c],
  );
  const previous = useRef("");
  useFrame((_, dt) => {
    const instance = ref.current;
    if (!instance) return;
    if (play) time.current += dt;
    const phase = (time.current % 3) - 1.5;
    const pressure = Math.exp(-5 * phase ** 2);
    const mark = [rx, ry, m, c, tension, impact ? phase : 0].join("/");
    if (previous.current === mark) return;
    previous.current = mark;
    const depth = impact ? (pressure * 10) / tension : 0;
    if (ball.current)
      ball.current.position.set(phase * 0.6, 0.02, 0.32 - depth + Math.max(0, Math.abs(phase) - 0.36) * 1.3);
    const { matrix, direction, unit, rotation, scale, a, b } = work;
    let index = 0;
    for (const { axis, offset, span } of rows) {
      for (let j = 0; j <= sections; j++) {
        const f = ((2 * j) / sections - 1) * span;
        const x = axis ? offset * rx : f * rx,
          y = axis ? f * ry : offset * ry;
        const local = Math.exp(-2 * (x * x + y * y));
        b.set(
          x,
          y + (!axis && impact ? pressure * local * 0.24 * Math.cos(4 * phase) : 0),
          (axis ? -0.011 : 0.011) - depth * local,
        );
        if (j) {
          direction.subVectors(b, a);
          scale.set(1, direction.length() + 0.001, 1);
          rotation.setFromUnitVectors(unit, direction.normalize());
          instance.setMatrixAt(index++, matrix.compose(a.lerp(b, 0.5), rotation, scale));
        }
        a.copy(b);
      }
    }
    instance.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={ref} args={[undefined, undefined, (m + c) * sections]} frustumCulled={false}>
        <cylinderGeometry args={[impact ? 0.013 : 0.007, impact ? 0.013 : 0.007, 1, 5]} />
        <meshStandardMaterial color={silver} />
      </instancedMesh>
      {impact && (
        <group ref={ball}>
          <Ball />
        </group>
      )}
    </>
  );
}

function Racket({ scene, setup: s, change, play, color = blue }: Props & { color?: string }) {
  const anatomy = scene === 0,
    impact = scene === 2,
    balance = scene === 1;
  const frame = frames[s.base]!,
    result = customise(frame, s.grams);
  const length = (balance ? frame.length : anatomy ? s.length : 686) / 100;
  const tip = length / 2,
    butt = -tip;
  const scale = Math.sqrt((balance ? frame.head : anatomy ? s.head : 100) / 100);
  const rx = 1.62 * scale,
    ry = 1.27 * scale;
  const centre = tip - rx;
  const r = anatomy ? s.beam / 220 : 0.105;
  const [m = 16, c = 19] = (impact ? patterns[s.pattern]! : "16×19").split("×").map(Number);
  const ring = useMemo(
    () =>
      new CatmullRomCurve3(
        Array.from(
          { length: 56 },
          (_, i) => new Vector3(rx * Math.cos((i * Math.PI) / 28), ry * Math.sin((i * Math.PI) / 28), 0),
        ),
        true,
      ),
    [rx, ry],
  );
  const part = (i: number, base: string) => (anatomy && s.part === i ? coral : base);
  const locations: Point[] = [
    [tip, 0, 0],
    [centre - rx, 0, 0],
    [butt + 2.3, 0.31, 0],
    [butt + 0.85, 0, 0],
    [butt, 0, 0],
    [centre, ry, 0],
    [centre, 0, 0],
  ];
  return (
    <group position-x={impact ? -centre : 0}>
      <group position-x={centre}>
        <mesh>
          <tubeGeometry args={[ring, 72, r, 10, true]} />
          <meshStandardMaterial color={part(0, color)} metalness={0.38} roughness={0.31} />
        </mesh>
        <Bed key={m + "-" + c} rx={rx} ry={ry} m={m} c={c} impact={impact} play={play} tension={s.tension} />
        {anatomy &&
          Array.from({ length: 36 }, (_, i) => (
            <mesh position={ring.getPoint(i / 36)} key={i}>
              <sphereGeometry args={[r * 1.09, 8, 6]} />
              <meshStandardMaterial color={part(5, "#253956")} />
            </mesh>
          ))}
        {impact && <Rod a={[0, 0, 0.25]} b={[1.5, 0, 0.65 + (30 - s.tension) * 0.04]} r={0.025} color={coral} />}
      </group>
      {[-1, 1].map((k) => (
        <Rod
          key={k}
          a={[butt + 1.55, k * 0.07, 0]}
          b={[centre - rx * 0.8, k * ry * 0.6, 0]}
          r={r * 0.9}
          color={part(2, color)}
        />
      ))}
      <Rod a={[centre - rx + 0.07, -0.37, 0]} b={[centre - rx + 0.07, 0.37, 0]} r={0.078} color={part(1, color)} />
      <Rod a={[butt, 0, 0]} b={[butt + 1.68, 0, 0]} r={0.165} color={part(3, silver)} sides={8} />
      <Rod a={[butt, 0, 0]} b={[butt + 0.12, 0, 0]} r={0.195} color={part(4, color)} sides={8} />
      {Array.from({ length: 13 }, (_, i) => (
        <mesh key={i} rotation={[0, Math.PI / 2, 0.11]} position-x={butt + 0.16 + i * 0.119}>
          <torusGeometry args={[0.16, 0.009, 6, 8]} />
          <meshStandardMaterial color="#536883" />
        </mesh>
      ))}
      {anatomy &&
        locations.map((position, i) => (
          <mesh
            key={i}
            position={position}
            position-z={0.17}
            onClick={(event) => {
              event.stopPropagation();
              change({ part: i });
            }}
          >
            <sphereGeometry args={[0.105, 16, 12]} />
            <meshBasicMaterial color={s.part === i ? coral : "white"} />
          </mesh>
        ))}
      {balance && (
        <>
          <Rod a={[butt + 1, -0.8, 0]} b={[butt + 1, 0.8, 0]} r={0.035} color={blue} />
          <Rod
            a={[butt + result.balance / 100, -0.82, 0]}
            b={[butt + result.balance / 100, 0.82, 0]}
            r={0.05}
            color={coral}
          />
          {(
            [
              [butt, 0, 0],
              [butt + 1, 0, 0],
              [tip - 1.7, 1.2, 0],
              [tip, 0, 0],
              [tip - 1.7, -1.2, 0],
            ] as Point[]
          ).map((v, i) => {
            const grams = s.grams[i === 4 ? 2 : i]!;
            return (
              <mesh
                key={i}
                position={v}
                onClick={(e) => {
                  e.stopPropagation();
                  change({ grams: addWeight(s.grams, i === 4 ? 2 : i) });
                }}
              >
                <sphereGeometry args={[0.18 + grams * 0.005, 14, 10]} />
                <meshStandardMaterial transparent opacity={grams ? 1 : 0.36} color={green} />
              </mesh>
            );
          })}
        </>
      )}
    </group>
  );
}

function Swing(props: Props & { sw: number; k: number }) {
  const group = useRef<Group>(null),
    time = useRef(1.15);
  useFrame((_, dt) => {
    if (props.play) time.current += dt;
    const progress = (time.current % 3) / 1.8;
    if (group.current) group.current.rotation.z = -0.95 + 1.9 * Math.min(1, (progress ** 2 * 320) / props.sw);
  });
  return (
    <group position={[props.k * 1.7, -1, 0]} scale={0.42} rotation-z={Math.PI / 2}>
      <group ref={group}>
        <group position-x={2.43}>
          <Racket {...props} color={props.k < 0 ? blue : coral} />
        </group>
      </group>
    </group>
  );
}
function Path({ angle, speed, spin, color }: { angle: number; speed: number; spin: number; color: string }) {
  const { line, end } = useMemo(() => {
    const result = flight(angle, speed, spin);
    const points = result.path.map((p) => new Vector3(p.x - 11.885, p.y, 0));
    return { line: new CatmullRomCurve3(points), end: points.at(-1)! };
  }, [angle, speed, spin]);
  return (
    <>
      <mesh>
        <tubeGeometry args={[line, 80, 0.063, 7, false]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <mesh position={end}>
        <sphereGeometry args={[0.21]} />
        <meshBasicMaterial color={color} />
      </mesh>
    </>
  );
}
function Court({ setup: s }: Props) {
  return (
    <group scale={0.26} position-y={-0.65}>
      <mesh rotation-x={-Math.PI / 2}>
        <planeGeometry args={[23.77, 10.97]} />
        <meshStandardMaterial color="#296572" side={DoubleSide} />
      </mesh>
      {[-5.485, -4.115, 4.115, 5.485].map((z) => (
        <Rod key={z} a={[-11.885, 0, z]} b={[11.885, 0, z]} r={0.045} color="white" />
      ))}
      {[-11.885, -6.4, 6.4, 11.885].map((x) => (
        <Rod
          key={x}
          a={[x, 0, Math.abs(x) > 10 ? -5.485 : -4.115]}
          b={[x, 0, Math.abs(x) > 10 ? 5.485 : 4.115]}
          r={0.045}
          color="white"
        />
      ))}
      <Rod a={[-6.4, 0, 0]} b={[6.4, 0, 0]} r={0.045} color="white" />
      <mesh rotation-y={Math.PI / 2} position-y={0.46}>
        <planeGeometry args={[11, 0.92]} />
        <meshBasicMaterial transparent opacity={0.32} side={DoubleSide} />
      </mesh>
      <Path angle={s.angleA} speed={s.speed} spin={s.spin} color={blue} />
      <Path angle={s.angleB} speed={s.speed} spin={s.spin} color={coral} />
    </group>
  );
}
function Profile({ shape, color }: { shape: number; color: string }) {
  const count = shape === -1 ? 18 : 1;
  return (
    <group>
      {Array.from({ length: count }, (_, i) => (
        <mesh key={i} position-y={-1.65 + ((i + 0.5) * 3.3) / count} rotation-y={i * 0.12}>
          <cylinderGeometry args={[0.37, 0.37, 3.3 / count, shape < 0 ? 5 : shape || 36]} />
          <meshStandardMaterial color={color} roughness={0.3} />
        </mesh>
      ))}
    </group>
  );
}
function GroovedCross({ shape, notch }: { shape: number; notch: boolean }) {
  const geometry = useMemo(() => {
    const cylinder = new CylinderGeometry(0.37, 0.37, 3.3, shape || 36, 60);
    const pos = cylinder.getAttribute("position");
    if (notch) {
      for (let i = 0; i < pos.count; i++) {
        const z = pos.getZ(i),
          along = pos.getY(i);
        if (z > 0) pos.setZ(i, z * (1 - 0.36 * Math.exp(-(along ** 2) / 0.05)));
      }
      pos.needsUpdate = true;
      cylinder.computeVertexNormals();
    }
    return cylinder;
  }, [shape, notch]);
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial color={blue} />
    </mesh>
  );
}
function Crossing({ scene, setup: s, play }: Props) {
  const active = useRef<Group>(null),
    time = useRef(1.15);
  const hybrid = scene === 4;
  useFrame((_, dt) => {
    if (play) time.current += dt;
    if (!active.current) return;
    const x = Math.sin(time.current * 2) * (hybrid ? (s.notch ? 0.045 : 0.22) : 0.92);
    active.current.position.x = x;
    active.current.position.z = hybrid ? (s.notch ? -0.6 : -0.73) : -Math.sqrt(1.07 ** 2 - x * x);
    active.current.rotation.y = hybrid ? 0 : time.current * 1.5;
  });
  return (
    <group rotation={[0.5, -0.42, 0.12]} scale={1.23}>
      <Profile shape={hybrid ? (strings[s.main]!.shape ?? 0) : s.shape} color={coral} />
      <group ref={active} position-z={hybrid ? -0.64 : -1.05} rotation-z={Math.PI / 2}>
        {hybrid ? <GroovedCross shape={strings[s.cross]!.shape ?? 0} notch={s.notch} /> : <Ball r={0.7} />}
      </group>
    </group>
  );
}
export function Geometry(props: Props) {
  switch (props.scene) {
    case 3:
      return (
        <>
          <Swing {...props} sw={props.setup.sw1} k={-1} />
          <Swing {...props} sw={props.setup.sw2} k={1} />
        </>
      );
    case 4:
    case 6:
      return <Crossing {...props} />;
    case 5:
      return <Court {...props} />;
    default:
      return <Racket {...props} />;
  }
}

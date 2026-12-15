import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import {
  addWeight,
  character,
  customise,
  defaults,
  flight,
  frames,
  label,
  patterns,
  shapes,
  type SceneProps,
} from "./model.js";
import strings from "./data/strings.json";
import { useCopy } from "./copy.js";
import { Select, Slider } from "./Catalogue.js";
import { Drawing } from "./Drawing.js";
const Viewer = lazy(() => import("./Viewer.js"));

class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Metrics({ values }: { values: [string, string][] }) {
  return (
    <div className="rg-values" aria-live="polite">
      {values.map(([name, v]) => (
        <div key={name}>
          <small>{name}</small>
          <b>{v}</b>
        </div>
      ))}
    </div>
  );
}
function Hybrid({ setup: s, change }: SceneProps) {
  const { t, num } = useCopy();
  const a = strings[s.main]!,
    b = strings[s.cross]!;
  const values = character(a, b);
  const point = (n: number, i: number) =>
    [60 + n * 10 * Math.sin(i * Math.PI * 0.4), 60 - n * 10 * Math.cos(i * Math.PI * 0.4)].join(",");
  const options = strings.map((item) => item.name);
  return (
    <>
      <Select title={t.mains} options={options} value={s.main} set={(main) => change({ main })} />
      <Select title={t.crosses} options={options} value={s.cross} set={(cross) => change({ cross })} />
      <label>
        <input type="checkbox" checked={s.notch} onChange={(e) => change({ notch: e.target.checked })} />{" "}
        {t.notch}
      </label>
      {(a.shape === null || b.shape === null) && <small>{t.unknownShape}</small>}
      {a.shape !== null && a.shape > 0 && a.kind === "poly" && b.kind !== "poly" && <b>{t.warn}</b>}
      <div className="rg-radar">
        <svg aria-hidden="true" viewBox="0 0 120 120">
          {[1, 2, 3, 4, 5].map((n) => (
            <polygon
              key={n}
              points={values.map((_, i) => point(n, i)).join(" ")}
              fill="none"
              stroke="currentColor"
              opacity=".35"
            />
          ))}
          <polygon
            points={values.map(point).join(" ")}
            fill="var(--color-accent)"
            fillOpacity=".4"
            stroke="var(--color-accent-text)"
          />
        </svg>
        <div>
          {t.radar.split(",").map((name, i) => (
            <div key={name}>
              {name} · {num(values[i]!)}/5
            </div>
          ))}
        </div>
      </div>
      <small>{t.estimate}</small>
    </>
  );
}
function Panel(props: SceneProps) {
  const { scene, setup: s, change } = props;
  const { t, num } = useCopy();
  const r = frames[s.base]!,
    m = customise(r, s.grams);
  switch (scene) {
    case 0:
      return (
        <>
          <Select
            title={t.scenes.split(",")[0]!}
            options={t.parts.split(",")}
            value={s.part}
            set={(part) => change({ part })}
          />
          <b>{t.partsInfo.split(",")[s.part]}</b>
          <Slider
            title={t.head}
            min={90}
            max={115}
            value={s.head}
            suffix={" in² (" + num(s.head * 6.4516, 0) + " cm²)"}
            set={(head) => change({ head })}
          />
          <Slider
            title={t.beam}
            min={18}
            max={30}
            value={s.beam}
            suffix=" mm"
            set={(beam) => change({ beam })}
          />
          <Slider
            title={t.length}
            min={660}
            max={735}
            value={s.length}
            suffix=" mm"
            set={(length) => change({ length })}
          />
        </>
      );
    case 1:
      return (
        <>
          <Select
            title={t.base}
            options={frames.map(label)}
            value={s.base}
            set={(base) => change({ base })}
          />
          <Metrics
            values={[
              [t.weight, m.weight + " g"],
              [t.balance, num(m.balance) + " mm"],
              ["SW", num(m.sw, 2)],
              ["TW", m.tw === null ? t.none : num(m.tw, 2)],
            ]}
          />
          <small>{t.drag}</small>
          <button
            draggable
            onDragStart={(e) => e.dataTransfer.setData("application/x-tcw-weight", "2")}
            onClick={() => change({ grams: addWeight(s.grams, 3) })}
          >
            +2 g · {t.positions.split(",")[3]}
          </button>
          {t.positions.split(",").map((title, i) => (
            <div
              key={title}
              className="rg-drop"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.getData("application/x-tcw-weight") === "2")
                  change({ grams: addWeight(s.grams, i) });
              }}
            >
              <Slider
                title={title}
                value={s.grams[i]!}
                min={0}
                max={20}
                suffix=" g"
                set={(value) => change({ grams: s.grams.map((v, j) => (j === i ? value : v)) })}
              />
            </div>
          ))}
          <button onClick={() => change({ grams: defaults.grams })}>{t.extra} → 0 g</button>
        </>
      );
    case 2:
      return (
        <>
          <Select
            title={t.pattern}
            options={patterns}
            value={s.pattern}
            set={(pattern) => change({ pattern })}
          />
          <Slider
            min={16}
            max={30}
            title={t.tension}
            value={s.tension}
            suffix={" kg (" + num(s.tension * 2.20462) + " lb)"}
            set={(tension) => change({ tension })}
          />
        </>
      );
    case 3:
      return (
        <>
          <Slider min={260} max={380} title="SW A" value={s.sw1} set={(sw1) => change({ sw1 })} />
          <Slider min={260} max={380} title="SW B" value={s.sw2} set={(sw2) => change({ sw2 })} />
          <Metrics
            values={[
              ["ω A", "100 %"],
              ["ω B", num(Math.sqrt(s.sw1 / s.sw2) * 100) + " %"],
            ]}
          />
        </>
      );
    case 4:
      return <Hybrid {...props} />;
    case 5:
      return (
        <>
          <Slider
            min={2}
            max={22}
            title={t.angle + " A"}
            value={s.angleA}
            suffix="°"
            set={(angleA) => change({ angleA })}
          />
          <Slider
            min={2}
            max={22}
            title={t.angle + " B"}
            value={s.angleB}
            suffix="°"
            set={(angleB) => change({ angleB })}
          />
          <Slider
            min={60}
            max={140}
            title={t.velocity}
            value={s.speed}
            suffix=" km/h"
            set={(speed) => change({ speed })}
          />
          <Slider
            min={0}
            max={4000}
            step={100}
            title="Topspin"
            value={s.spin}
            suffix=" rpm"
            set={(spin) => change({ spin })}
          />
          <small>{t.distance}</small>
          <Metrics
            values={[
              ["A", num(flight(s.angleA, s.speed, s.spin).distance) + " m"],
              ["B", num(flight(s.angleB, s.speed, s.spin).distance) + " m"],
            ]}
          />
        </>
      );
    default:
      return (
        <Select
          title={t.shape}
          options={t.shapes.split(",")}
          value={shapes.indexOf(s.shape)}
          set={(i) => change({ shape: shapes[i]! })}
        />
      );
  }
}

const flightScene = 5;

function FlightNote() {
  const { t } = useCopy();
  return (
    <>
      <h3>{t.flightTitle}</h3>
      <p>{t.flight}</p>
    </>
  );
}

export function Lab({ print }: { print: boolean }) {
  const { t } = useCopy();
  const [interacted, setInteracted] = useState(false);
  const [scene, setScene] = useState(flightScene);
  const scenes = t.scenes.split(",");
  const [setup, setSetup] = useState(defaults);
  const [visible, setVisible] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((e) => e.isIntersecting)),
      {
        rootMargin: "100px",
      },
    );
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const props = {
    scene,
    setup,
    change: (patch: Partial<typeof defaults>) => setSetup((prev) => ({ ...prev, ...patch })),
  };
  const fallback = (
    <div className="rg-static">
      <Drawing scene={scene} setup={setup} />
      <span>{t.static}</span>
    </div>
  );
  if (print)
    return (
      <>
        {scenes.map((name, i) => (
          <section key={name}>
            <h3>{name}</h3>
            <Drawing scene={i} setup={setup} />
            <p>{t.sceneInfo.split("/")[i]}</p>
            {i === flightScene && <FlightNote />}
          </section>
        ))}
      </>
    );
  return (
    <section data-no-swipe="">
      <Select title={t.modelChoice} options={scenes} value={scene} set={setScene} />
      <div
        className="rg-lab"
        onPointerDown={() => setInteracted(true)}
        onKeyDown={() => setInteracted(true)}
        onWheel={() => setInteracted(true)}
      >
        <div ref={box} className="rg-stage">
          {visible ? (
            <Boundary fallback={fallback}>
              <Suspense fallback={fallback}>
                <Viewer key={scene} interacted={interacted} {...props} />
              </Suspense>
            </Boundary>
          ) : (
            fallback
          )}
        </div>
        <div className="rg-panel">
          <Panel {...props} />
        </div>
      </div>
      <p>{t.sceneInfo.split("/")[scene]}</p>
      {scene === flightScene && <FlightNote />}
    </section>
  );
}

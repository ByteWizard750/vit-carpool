import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ArrowRight, Compass, MapPin, Sparkles } from 'lucide-react';

interface CorridorStop {
  id: string;
  label: string;
  searchQuery: string;
  x: number;
  z: number;
  eta: string;
  typicalSplit: string;
  note: string;
  pinColor: number;
}

const CORRIDOR_STOPS: CorridorStop[] = [
  {
    id: 'vit',
    label: 'VIT Chennai',
    searchQuery: 'VIT Chennai Campus',
    x: -11,
    z: 0.4,
    eta: 'Origin Hub',
    typicalSplit: 'Campus Gate',
    note: 'Daily departures from Main Gate & Hostel blocks',
    pinColor: 0x2563eb,
  },
  {
    id: 'kelambakkam',
    label: 'Kelambakkam',
    searchQuery: 'Kelambakkam',
    x: -5.2,
    z: -3.2,
    eta: '~12 mins',
    typicalSplit: '₹40 – ₹70 / seat',
    note: 'OMR junction & bus transit corridor',
    pinColor: 0x10b981,
  },
  {
    id: 'tambaram',
    label: 'Tambaram',
    searchQuery: 'Tambaram Railway Station',
    x: 1.2,
    z: -3.2,
    eta: '~25 mins',
    typicalSplit: '₹90 – ₹150 / seat',
    note: 'Most popular student train & GST Road hub',
    pinColor: 0xf59e0b,
  },
  {
    id: 'airport',
    label: 'Airport',
    searchQuery: 'Chennai International Airport',
    x: 10.2,
    z: -3.6,
    eta: '~45 mins',
    typicalSplit: '₹150 – ₹220 / seat',
    note: 'Ideal for Shared Cabs during semester breaks',
    pinColor: 0xef4444,
  },
];

interface Corridor3DShowcaseProps {
  onSelectRoute: (origin: string, destination: string) => void;
  variant?: 'hero' | 'section';
}

export const Corridor3DShowcase: React.FC<Corridor3DShowcaseProps> = ({
  onSelectRoute,
  variant = 'section',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tagRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [selectedStopId, setSelectedStopId] = useState<string>('tambaram');
  const [webglSupported, setWebglSupported] = useState<boolean>(true);

  const selectedStop =
    CORRIDOR_STOPS.find((s) => s.id === selectedStopId) || CORRIDOR_STOPS[2];

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setWebglSupported(false);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-15, 15, 6, -6, 0.1, 100);
    camera.position.set(0, 14.5, 20);
    camera.lookAt(0, 0.2, 0);

    // Bright physically-scaled lighting for Three.js r155+ (crisp whites & vibrant car)
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8fa0ff, 2.2));
    const dirLight = new THREE.DirectionalLight(0xfff2df, 2.0);
    dirLight.position.set(-8, 16, 8);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(2048, 2048);
    const sc = dirLight.shadow.camera;
    sc.left = -18;
    sc.right = 18;
    sc.top = 14;
    sc.bottom = -14;
    scene.add(dirLight);

    const makeMat = (color: number, emissive = 0x000000, emissiveIntensity = 0) =>
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.55,
        metalness: 0.08,
        emissive,
        emissiveIntensity,
      });

    const addMesh = (
      geo: THREE.BufferGeometry,
      matOrColor: THREE.Material | number,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = scene,
    ) => {
      const mat =
        typeof matOrColor === 'number' ? makeMat(matOrColor) : matOrColor;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    const addBox = (
      w: number,
      h: number,
      d: number,
      color: number,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = scene,
    ) => addMesh(new THREE.BoxGeometry(w, h, d), color, x, y, z, parent);

    // Soft shadow ground plane
    const ground = addMesh(
      new THREE.PlaneGeometry(80, 40),
      new THREE.ShadowMaterial({ opacity: 0.24 }),
      0,
      0,
      0,
    );
    ground.rotation.x = -Math.PI / 2;
    ground.castShadow = false;

    // Stylized Chennai terrain & irregular wavy lakes (staggered Y heights to prevent z-fighting)
    const addWavyPatch = (
      cx: number,
      cz: number,
      pts: [number, number][],
      color: number,
      y: number,
    ) => {
      const shape = new THREE.Shape();
      const vecs = pts.map(([px, pz]) => new THREE.Vector2(px, pz));
      const curve = new THREE.SplineCurve([...vecs, vecs[0]]);
      const sampled = curve.getPoints(48);
      shape.moveTo(sampled[0].x, sampled[0].y);
      sampled.slice(1).forEach((p) => shape.lineTo(p.x, p.y));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false });
      const m = addMesh(geo, color, cx, y, cz);
      m.rotation.x = -Math.PI / 2;
      m.castShadow = false;
    };

    addWavyPatch(
      -7,
      -2.5,
      [
        [-4.2, -0.6],
        [-1.8, -2.0],
        [1.6, -1.7],
        [4.1, -0.3],
        [3.2, 1.5],
        [-0.4, 2.0],
        [-3.6, 1.3],
      ],
      0x2952d9,
      0.015,
    );
    addWavyPatch(
      5.2,
      2.6,
      [
        [-5.0, -0.5],
        [-2.4, -1.9],
        [1.4, -1.4],
        [4.6, -1.7],
        [5.2, 0.4],
        [2.6, 2.0],
        [-1.2, 1.7],
        [-4.4, 1.4],
      ],
      0x0ea5e9,
      0.02,
    );
    addWavyPatch(
      6.1,
      2.7,
      [
        [-2.8, -0.3],
        [-1.0, -1.2],
        [1.3, -0.9],
        [2.9, 0.1],
        [1.8, 1.2],
        [-0.8, 1.0],
        [-2.4, 0.7],
      ],
      0x38bdf8,
      0.065,
    );
    addWavyPatch(
      -10.8,
      3.8,
      [
        [-3.8, -0.5],
        [-1.2, -1.7],
        [2.1, -1.4],
        [3.8, 0.2],
        [2.2, 1.6],
        [-1.5, 1.5],
      ],
      0x2563eb,
      0.015,
    );

    // Low-poly hills (lowered right peak so it clears the search card)
    [
      [-9.2, -4.4, 2.3],
      [-7.4, -4.8, 1.6],
      [3.0, -4.6, 1.85],
      [4.8, -4.4, 1.45],
      [13.0, 1.5, 1.7],
    ].forEach(([x, z, h]) => {
      addMesh(
        new THREE.ConeGeometry(h * 0.6, h, 4),
        0x3b82f6,
        x,
        h / 2,
        z,
      );
    });

    // Emerald campus trees (positioned off to the sides/back so no tree blocks the car)
    [
      [-6.8, -4.0],
      [-3.4, -4.2],
      [-13.6, 1.8],
      [13.4, -0.4],
      [-13.2, -1.2],
      [8.2, -4.2],
      [-10.8, -3.2],
    ].forEach(([x, z]) => {
      addMesh(new THREE.CylinderGeometry(0.1, 0.1, 0.5, 8), 0x78350f, x, 0.25, z);
      addMesh(new THREE.SphereGeometry(0.5, 20, 16), 0x10b981, x, 0.9, z);
    });

    // Corridor road spline (extended cleanly to the right edge)
    const curvePoints = [
      [-12.5, 2.2],
      [-6, 0.2],
      [-1, 2],
      [4, -0.6],
      [7, -2],
      [11, -1.6],
      [15.2, -1.1],
    ].map(([x, z]) => new THREE.Vector3(x, 0.08, z));
    const path = new THREE.CatmullRomCurve3(curvePoints);

    const road = addMesh(
      new THREE.TubeGeometry(path, 200, 0.78, 12, false),
      0x0f172a,
      0,
      0.04,
      0,
    );
    road.scale.y = 0.08;
    road.castShadow = false;

    // Dashed lane markers
    for (let i = 1; i < 40; i++) {
      const u = i / 40;
      const q = path.getPointAt(u);
      const t = path.getTangentAt(u);
      const dash = addBox(0.34, 0.03, 0.1, 0xe2e8f0, q.x, 0.14, q.z);
      dash.rotation.y = Math.atan2(-t.z, t.x);
      dash.castShadow = false;
    }

    // Bright white 3D destination pins (no floating rings)
    const brightWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.02,
      emissive: 0xffffff,
      emissiveIntensity: 0.12,
    });
    CORRIDOR_STOPS.slice(1).forEach((stop) => {
      if (stop.id === 'airport') {
        // Stylized 3D Airport Terminal + Control Tower + Airplane
        const airportGroup = new THREE.Group();
        airportGroup.position.set(stop.x, 0, stop.z);
        scene.add(airportGroup);

        // Terminal building
        addMesh(new RoundedBoxGeometry(2.1, 0.72, 1.15, 3, 0.12), brightWhiteMat, 0, 0.36, 0, airportGroup);
        addMesh(new RoundedBoxGeometry(1.7, 0.28, 0.08, 2, 0.03), 0x1e3a8a, 0, 0.42, 0.56, airportGroup);
        // Control tower
        addMesh(new THREE.CylinderGeometry(0.18, 0.24, 1.35, 16), brightWhiteMat, -0.75, 0.68, -0.35, airportGroup);
        addMesh(new THREE.CylinderGeometry(0.34, 0.22, 0.32, 16), 0x1e3a8a, -0.75, 1.42, -0.35, airportGroup);
        addMesh(new THREE.CylinderGeometry(0.38, 0.38, 0.08, 16), brightWhiteMat, -0.75, 1.6, -0.35, airportGroup);

        // Sleek stylized 3D Airplane hovering at takeoff angle
        const plane = new THREE.Group();
        plane.position.set(0.35, 1.65, 0.15);
        plane.rotation.set(0.12, -0.35, 0.22);
        airportGroup.add(plane);

        // Fuselage & nose cone
        const fuselage = addMesh(new THREE.CylinderGeometry(0.22, 0.18, 1.75, 20), brightWhiteMat, 0, 0, 0, plane);
        fuselage.rotation.z = Math.PI / 2;
        const nose = addMesh(new THREE.ConeGeometry(0.22, 0.45, 20), brightWhiteMat, 1.08, 0, 0, plane);
        nose.rotation.z = -Math.PI / 2;
        // Cockpit glass
        addMesh(new RoundedBoxGeometry(0.28, 0.14, 0.24, 2, 0.04), 0x1e3a8a, 0.72, 0.12, 0, plane);
        // Main swept wings
        const wingL = addMesh(new RoundedBoxGeometry(0.55, 0.06, 1.15, 2, 0.02), brightWhiteMat, 0.05, -0.04, 0.62, plane);
        wingL.rotation.y = -0.28;
        const wingR = addMesh(new RoundedBoxGeometry(0.55, 0.06, 1.15, 2, 0.02), brightWhiteMat, 0.05, -0.04, -0.62, plane);
        wingR.rotation.y = 0.28;
        // Red tail fin & horizontal stabilizers
        const tailFin = addMesh(new RoundedBoxGeometry(0.36, 0.44, 0.06, 2, 0.02), makeMat(0xef4444, 0xef4444, 0.15), -0.72, 0.24, 0, plane);
        tailFin.rotation.z = 0.25;
        addMesh(new RoundedBoxGeometry(0.24, 0.05, 0.72, 2, 0.02), brightWhiteMat, -0.74, 0.04, 0, plane);
        return;
      }

      addMesh(new THREE.SphereGeometry(0.52, 32, 24), brightWhiteMat, stop.x, 1.75, stop.z);
      const cone = addMesh(
        new THREE.ConeGeometry(0.46, 1.05, 32),
        brightWhiteMat,
        stop.x,
        0.88,
        stop.z,
      );
      cone.rotation.x = Math.PI;
      addMesh(
        new THREE.SphereGeometry(0.26, 24, 16),
        makeMat(stop.pinColor, stop.pinColor, 0.2),
        stop.x,
        1.8,
        stop.z + 0.36,
      );
    });

    // VIT Chennai Campus landmark (wider wing + taller central academic tower & more windows)
    addMesh(new THREE.BoxGeometry(2.8, 0.95, 1.3), brightWhiteMat, -11, 0.48, 0.2);
    addMesh(new THREE.BoxGeometry(1.35, 1.85, 1.35), brightWhiteMat, -11, 0.92, 0.2);
    const sideRoof = addBox(2.92, 0.14, 1.42, 0xfbbf24, -11, 1.0, 0.2);
    sideRoof.castShadow = false;
    const mainRoof = addMesh(
      new THREE.ConeGeometry(1.18, 0.72, 4),
      0xfbbf24,
      -11,
      2.2,
      0.2,
    );
    mainRoof.rotation.y = Math.PI / 4;
    mainRoof.scale.z = 0.85;
    // Lower wing windows
    [-12.05, -11.55, -10.45, -9.95].forEach((wx) => {
      addBox(0.22, 0.34, 0.05, 0x2563eb, wx, 0.56, 0.87);
    });
    // Central tower windows (2 rows x 2 cols)
    [0.75, 1.35].forEach((wy) => {
      [-11.28, -10.72].forEach((wx) => {
        addBox(0.24, 0.3, 0.05, 0x2563eb, wx, wy, 0.9);
      });
    });

    // Stylish sporty crimson-red car with white sloped cabin, side mirrors, rear spoiler & front grille
    const car = new THREE.Group();
    scene.add(car);

    // Smooth rounded lower body (vivid crimson red)
    addMesh(
      new RoundedBoxGeometry(3.55, 0.66, 1.66, 5, 0.26),
      makeMat(0xef4444, 0xef4444, 0.14),
      0,
      0.7,
      0,
      car,
    );

    // Sporty front splitter / grille
    addMesh(
      new RoundedBoxGeometry(0.14, 0.22, 1.15, 2, 0.05),
      0x0f172a,
      1.76,
      0.56,
      0,
      car,
    );

    // Sleek bright white fastback cabin extruded along Z (front points +X)
    const cabinShape = new THREE.Shape();
    cabinShape.moveTo(-1.18, 0);
    cabinShape.lineTo(1.02, 0);
    cabinShape.lineTo(0.36, 0.68);
    cabinShape.lineTo(-0.76, 0.68);
    cabinShape.closePath();
    const cabinGeo = new THREE.ExtrudeGeometry(cabinShape, {
      depth: 1.34,
      bevelEnabled: true,
      bevelSize: 0.1,
      bevelThickness: 0.1,
      bevelSegments: 4,
    });
    cabinGeo.translate(0, 0.96, -0.67);
    addMesh(cabinGeo, brightWhiteMat, 0, 0, 0, car);

    // Distinct dark-blue windows: sloped front windshield + 2 split side windows
    const windowMat = makeMat(0x1e3a8a, 0x0f172a, 0.12);
    const frontGlass = addMesh(
      new RoundedBoxGeometry(0.14, 0.48, 1.16, 2, 0.04),
      windowMat,
      0.72,
      1.32,
      0,
      car,
    );
    frontGlass.rotation.z = 0.72;

    const makeSlopedWindow = (pts: [number, number][], zPos: number) => {
      const ws = new THREE.Shape();
      ws.moveTo(pts[0][0], pts[0][1]);
      pts.slice(1).forEach(([px, py]) => ws.lineTo(px, py));
      ws.closePath();
      const wg = new THREE.ExtrudeGeometry(ws, { depth: 0.04, bevelEnabled: false });
      return addMesh(wg, windowMat, 0, 1.01, zPos, car);
    };

    const headlightMat = makeMat(0xfef08a, 0xfef08a, 0.9);
    [1, -1].forEach((side) => {
      const zOff = side > 0 ? 0.75 : -0.79;
      makeSlopedWindow(
        [
          [-0.96, 0.05],
          [-0.14, 0.05],
          [-0.14, 0.52],
          [-0.7, 0.52],
        ],
        zOff,
      );
      makeSlopedWindow(
        [
          [-0.02, 0.05],
          [0.8, 0.05],
          [0.3, 0.52],
          [-0.02, 0.52],
        ],
        zOff,
      );

      // Side mirrors
      addMesh(
        new RoundedBoxGeometry(0.18, 0.12, 0.22, 2, 0.04),
        makeMat(0xef4444, 0xef4444, 0.14),
        0.58,
        1.02,
        side * 0.88,
        car,
      );

      [-1.04, 1.04].forEach((wx) => {
        const tire = addMesh(
          new THREE.CylinderGeometry(0.39, 0.39, 0.32, 32),
          0x0f172a,
          wx,
          0.39,
          side * 0.8,
          car,
        );
        tire.rotation.x = Math.PI / 2;
        const rim = addMesh(
          new THREE.CylinderGeometry(0.2, 0.2, 0.35, 24),
          0xf1f5f9,
          wx,
          0.39,
          side * 0.8,
          car,
        );
        rim.rotation.x = Math.PI / 2;
      });

      // LED headlights at the front (+X) only
      addMesh(
        new RoundedBoxGeometry(0.14, 0.16, 0.32, 2, 0.05),
        headlightMat,
        1.76,
        0.74,
        side * 0.52,
        car,
      );
    });

    car.scale.set(1.06, 1.06, 1.06);

    let isMobileViewport = el.clientWidth < 640;
    let viewWidth = el.clientWidth;
    let viewHeight = el.clientHeight;

    const projectTags = () => {
      if (viewWidth === 0 || viewHeight === 0) return;
      CORRIDOR_STOPS.forEach((stop, idx) => {
        const tag = tagRefs.current[idx];
        if (!tag) return;
        const p = new THREE.Vector3(stop.x, 2.55, stop.z).project(camera);
        const px = ((p.x + 1) / 2) * viewWidth;
        const py = ((1 - p.y) / 2) * viewHeight;
        const outOfBounds = px < 28 || px > viewWidth - 28;
        tag.style.left = `${px}px`;
        tag.style.top = `${py}px`;
        tag.style.opacity = outOfBounds ? '0' : '1';
        tag.style.pointerEvents = outOfBounds ? 'none' : 'auto';
      });
    };

    const updateSize = () => {
      if (!el) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w === 0 || h === 0) return;
      viewWidth = w;
      viewHeight = h;
      isMobileViewport = w < 640;
      const half = Math.max(11.8, (4.8 * w) / h);
      const v = (half * h) / w;
      renderer.setSize(w, h);
      camera.left = -half;
      camera.right = half;
      camera.top = v;
      camera.bottom = -v;
      camera.zoom = isMobileViewport ? 1.85 : 1;
      if (!isMobileViewport) {
        camera.position.x = 0;
      }
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      projectTags();
    };

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let rafId = 0;

    const animate = (ms: number) => {
      const u = reducedMotion.matches ? 0.42 : 0.08 + ((ms / 16000) % 1) * 0.84;
      const q = path.getPointAt(u);
      const t = path.getTangentAt(u);
      const bob = reducedMotion.matches ? 0 : Math.sin(ms * 0.012) * 0.03;
      car.position.set(q.x, 0.1 + bob, q.z);
      car.rotation.y = Math.atan2(-t.z, t.x);

      if (isMobileViewport) {
        camera.position.x = car.position.x;
        camera.updateMatrixWorld();
      }
      projectTags();

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => updateSize())
        : null;
    resizeObserver?.observe(el);
    window.addEventListener('resize', updateSize);
    updateSize();
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updateSize);
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) {
          mesh.geometry.dispose();
        }
        if (mesh.material) {
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m.dispose());
          } else {
            mesh.material.dispose();
          }
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentNode === el) {
        el.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (variant === 'hero') {
    if (!webglSupported) return null;
    return (
      <div
        ref={containerRef}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: '320px',
          width: '100%',
          zIndex: 1,
          pointerEvents: 'auto',
        }}
        role="img"
        aria-label="3D animated map of a carpool vehicle traveling from VIT Chennai past Kelambakkam and Tambaram to Chennai Airport"
      >
        {CORRIDOR_STOPS.map((stop, idx) => {
          const isSelected = stop.id === selectedStopId;
          return (
            <button
              key={stop.id}
              ref={(el) => {
                tagRefs.current[idx] = el;
              }}
              type="button"
              onClick={() => {
                setSelectedStopId(stop.id);
                onSelectRoute(
                  'VIT Chennai Campus',
                  stop.id === 'vit' ? 'Tambaram Railway Station' : stop.searchQuery,
                );
              }}
              title={
                stop.id === 'vit'
                  ? 'Explore rides from VIT Chennai'
                  : `Find rides from VIT Chennai to ${stop.label}`
              }
              style={{
                position: 'absolute',
                transform: 'translate(-50%, -100%)',
                backgroundColor: isSelected ? '#0f172a' : '#ffffff',
                color: isSelected ? '#ffffff' : '#0f172a',
                border: isSelected
                  ? '2px solid #f59e0b'
                  : '1px solid rgba(15,23,42,0.12)',
                fontSize: '0.76rem',
                fontWeight: 700,
                padding: '4px 10px',
                borderRadius: '999px',
                whiteSpace: 'nowrap',
                boxShadow: '0 6px 16px rgba(15,23,42,0.28)',
                cursor: 'pointer',
              }}
            >
              {stop.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <section
      className="section-padding"
      style={{ backgroundColor: '#ffffff', paddingTop: '24px', paddingBottom: '28px' }}
      aria-label="Interactive VIT Chennai 3D Corridor Map"
    >
      <div className="container">
        <div
          style={{
            background: 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 55%, #1d4ed8 100%)',
            borderRadius: '24px',
            overflow: 'hidden',
            boxShadow: '0 24px 60px rgba(30, 58, 138, 0.22)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            position: 'relative',
          }}
        >
          {/* Top Bar */}
          <div
            style={{
              padding: '20px 24px 10px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 10px',
                  borderRadius: '999px',
                  backgroundColor: 'rgba(255, 255, 255, 0.14)',
                  color: '#dbeafe',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  letterSpacing: '0.04em',
                  marginBottom: '6px',
                }}
              >
                <Sparkles size={12} />
                <span>INTERACTIVE CAMPUS CORRIDORS</span>
              </div>
              <h2
                style={{
                  color: '#ffffff',
                  fontSize: 'clamp(1.25rem, 2.5vw, 1.65rem)',
                  margin: 0,
                  fontWeight: 700,
                }}
              >
                Built for Daily Chennai Transit Routes
              </h2>
            </div>

            {/* Stop Selector Pills */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {CORRIDOR_STOPS.map((stop) => {
                const active = stop.id === selectedStopId;
                return (
                  <button
                    key={stop.id}
                    type="button"
                    onClick={() => setSelectedStopId(stop.id)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '999px',
                      border: active
                        ? '1px solid #ffffff'
                        : '1px solid rgba(255,255,255,0.28)',
                      backgroundColor: active
                        ? '#ffffff'
                        : 'rgba(15, 23, 42, 0.25)',
                      color: active ? '#1e3a8a' : '#e2e8f0',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <MapPin size={12} />
                    <span>{stop.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3D Canvas */}
          {webglSupported ? (
            <div
              ref={containerRef}
              style={{
                position: 'relative',
                height: 'clamp(250px, 34vw, 390px)',
                width: '100%',
              }}
              role="img"
              aria-label="3D animated map of a carpool vehicle traveling from VIT Chennai past Kelambakkam and Tambaram to Chennai Airport"
            >
              {CORRIDOR_STOPS.map((stop, idx) => {
                const isSelected = stop.id === selectedStopId;
                return (
                  <button
                    key={stop.id}
                    ref={(el) => {
                      tagRefs.current[idx] = el;
                    }}
                    type="button"
                    onClick={() => setSelectedStopId(stop.id)}
                    style={{
                      position: 'absolute',
                      transform: 'translate(-50%, -100%)',
                      backgroundColor: isSelected ? '#0f172a' : '#ffffff',
                      color: isSelected ? '#ffffff' : '#0f172a',
                      border: isSelected
                        ? '2px solid #f59e0b'
                        : '1px solid rgba(15,23,42,0.12)',
                      fontSize: '0.76rem',
                      fontWeight: 700,
                      padding: '4px 10px',
                      borderRadius: '999px',
                      whiteSpace: 'nowrap',
                      boxShadow: '0 6px 16px rgba(15,23,42,0.25)',
                      cursor: 'pointer',
                    }}
                  >
                    {stop.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div
              style={{
                padding: '36px 24px',
                textAlign: 'center',
                color: '#dbeafe',
                fontSize: '0.9rem',
              }}
            >
              VIT Chennai → Kelambakkam → Tambaram → Chennai Airport
            </div>
          )}

          {/* Bottom Glassmorphic Route Strip */}
          <div
            style={{
              margin: '0 16px 16px',
              padding: '14px 18px',
              borderRadius: '16px',
              backgroundColor: 'rgba(15, 23, 42, 0.42)',
              backdropFilter: 'blur(10px)',
              border: '1px solid rgba(255, 255, 255, 0.16)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
              color: '#ffffff',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(37, 99, 235, 0.5)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Compass size={18} color="#93c5fd" />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                  {selectedStop.id === 'vit'
                    ? 'VIT Chennai Campus → City Hubs'
                    : `VIT Chennai → ${selectedStop.label}`}
                </div>
                <div style={{ fontSize: '0.78rem', color: '#cbd5e1' }}>
                  {selectedStop.eta} • {selectedStop.typicalSplit} — {selectedStop.note}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                onSelectRoute(
                  'VIT Chennai Campus',
                  selectedStop.id === 'vit'
                    ? 'Tambaram Railway Station'
                    : selectedStop.searchQuery,
                )
              }
              style={{
                padding: '9px 16px',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: '#f59e0b',
                color: '#0f172a',
                fontWeight: 700,
                fontSize: '0.84rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <span>
                {selectedStop.id === 'vit'
                  ? 'Explore Rides'
                  : `Find Rides to ${selectedStop.label}`}
              </span>
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};

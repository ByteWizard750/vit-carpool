import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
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
    x: -5,
    z: -1.6,
    eta: '~12 mins',
    typicalSplit: '₹40 – ₹70 / seat',
    note: 'OMR junction & bus transit corridor',
    pinColor: 0x10b981,
  },
  {
    id: 'tambaram',
    label: 'Tambaram',
    searchQuery: 'Tambaram Railway Station',
    x: 1,
    z: -0.7,
    eta: '~25 mins',
    typicalSplit: '₹90 – ₹150 / seat',
    note: 'Most popular student train & GST Road hub',
    pinColor: 0xf59e0b,
  },
  {
    id: 'airport',
    label: 'Airport',
    searchQuery: 'Chennai International Airport',
    x: 10.6,
    z: -3.4,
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
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-15, 15, 6, -6, 0.1, 100);
    camera.position.set(0, 15, 19);
    camera.lookAt(0, 0, 0);

    // Studio lighting tuned to brand indigo/blue
    scene.add(new THREE.HemisphereLight(0xffffff, 0x1e3a8a, 0.9));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.7);
    dirLight.position.set(-8, 17, 9);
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

    // Stylized Chennai terrain & water/campus zones
    const addBlob = (x: number, z: number, rx: number, rz: number, color: number) => {
      const m = addMesh(
        new THREE.CylinderGeometry(1, 1, 0.04, 48),
        color,
        x,
        0.02,
        z,
      );
      m.scale.set(rx, 1, rz);
      m.castShadow = false;
    };
    addBlob(-7, -2, 4.4, 2.0, 0x1d4ed8);
    addBlob(5, 3, 5.2, 2.1, 0x0284c7);
    addBlob(6, 3.2, 3.1, 1.3, 0x38bdf8);
    addBlob(-11, 4, 4.2, 2.0, 0x1e40af);

    // Low-poly hills
    [
      [-9, -4.2, 2.5],
      [-7.4, -4.6, 1.7],
      [3, -5.0, 2.8],
      [4.8, -4.6, 1.9],
      [13, 1.5, 2.2],
    ].forEach(([x, z, h]) => {
      addMesh(
        new THREE.ConeGeometry(h * 0.6, h, 4),
        0x3b82f6,
        x,
        h / 2,
        z,
      );
    });

    // Emerald campus trees
    [
      [-4, -2.6],
      [-3.2, -3.1],
      [0, 3.6],
      [9, 0.8],
      [-13, 0],
      [8, -4],
      [-8.5, 3.4],
    ].forEach(([x, z]) => {
      addMesh(new THREE.CylinderGeometry(0.1, 0.1, 0.5, 8), 0x78350f, x, 0.25, z);
      addMesh(new THREE.SphereGeometry(0.5, 20, 16), 0x10b981, x, 0.9, z);
    });

    // Corridor road spline
    const curvePoints = [
      [-12, 2.2],
      [-6, 0.2],
      [-1, 2],
      [4, -0.6],
      [7, -2],
      [11, -1.6],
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

    // Destination 3D pins
    const pulseRings: THREE.Mesh[] = [];
    CORRIDOR_STOPS.slice(1).forEach((stop) => {
      addMesh(new THREE.SphereGeometry(0.52, 32, 24), 0xffffff, stop.x, 1.75, stop.z);
      const cone = addMesh(
        new THREE.ConeGeometry(0.46, 1.05, 32),
        0xffffff,
        stop.x,
        0.88,
        stop.z,
      );
      cone.rotation.x = Math.PI;
      addMesh(
        new THREE.SphereGeometry(0.26, 24, 16),
        makeMat(stop.pinColor, stop.pinColor, 0.35),
        stop.x,
        1.8,
        stop.z + 0.36,
      );
      const ring = addMesh(
        new THREE.RingGeometry(0.45, 0.65, 32),
        new THREE.MeshBasicMaterial({
          color: stop.pinColor,
          transparent: true,
          opacity: 0.45,
          side: THREE.DoubleSide,
        }),
        stop.x,
        0.07,
        stop.z,
      );
      ring.rotation.x = -Math.PI / 2;
      ring.castShadow = false;
      pulseRings.push(ring);
    });

    // VIT Chennai Campus landmark building
    addBox(2.1, 1.05, 1.25, 0xffffff, -11, 0.52, 0.2);
    const roof = addMesh(
      new THREE.ConeGeometry(1.55, 0.78, 4),
      0xf59e0b,
      -11,
      1.42,
      0.2,
    );
    roof.rotation.y = Math.PI / 4;
    roof.scale.z = 0.65;
    [-11.6, -11, -10.4].forEach((wx) => {
      addBox(0.28, 0.5, 0.05, 0x2563eb, wx, 0.44, 0.85);
    });

    // Detailed VIT Carpool vehicle
    const car = new THREE.Group();
    scene.add(car);

    const extrudePart = (
      pts: [number, number][],
      depth: number,
      color: number,
      y: number,
    ) => {
      const shape = new THREE.Shape();
      shape.moveTo(pts[0][0], pts[0][1]);
      pts.slice(1).forEach(([px, py]) => shape.lineTo(px, py));
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: true,
        bevelSize: 0.12,
        bevelThickness: 0.12,
        bevelSegments: 4,
      });
      return addMesh(geo, color, 0, y, -depth / 2, car);
    };

    // Lower body in brand amber-gold + white cabin
    extrudePart(
      [
        [-1.7, 0],
        [1.7, 0],
        [1.75, 0.55],
        [1.1, 0.7],
        [-1.7, 0.7],
      ],
      1.6,
      0xf59e0b,
      0.45,
    );
    extrudePart(
      [
        [-1.55, 0],
        [0.95, 0],
        [0.35, 0.8],
        [-1.4, 0.8],
      ],
      1.45,
      0xffffff,
      1.18,
    );

    const headlightMat = makeMat(0xfef08a, 0xfef08a, 0.7);
    [1, -1].forEach((side) => {
      extrudePart(
        [
          [-1.35, 0.08],
          [-0.55, 0.08],
          [-0.55, 0.66],
          [-1.25, 0.66],
        ],
        0.02,
        0x1e3a8a,
        1.2,
      ).position.z = side * 0.83;
      extrudePart(
        [
          [-0.35, 0.08],
          [0.65, 0.08],
          [0.28, 0.66],
          [-0.35, 0.66],
        ],
        0.02,
        0x1e3a8a,
        1.2,
      ).position.z = side * 0.83;

      [-1.05, 1.05].forEach((wx) => {
        const tire = addMesh(
          new THREE.CylinderGeometry(0.42, 0.42, 0.35, 32),
          0x0f172a,
          wx,
          0.42,
          side * 0.82,
          car,
        );
        tire.rotation.x = Math.PI / 2;
        const rim = addMesh(
          new THREE.CylinderGeometry(0.18, 0.18, 0.38, 24),
          0xe2e8f0,
          wx,
          0.42,
          side * 0.82,
          car,
        );
        rim.rotation.x = Math.PI / 2;
      });

      addMesh(
        new THREE.BoxGeometry(0.08, 0.18, 0.34),
        headlightMat,
        1.86,
        0.85,
        side * 0.5,
        car,
      );
    });

    // Roof luggage
    addBox(0.9, 0.34, 1.0, 0x2563eb, -0.95, 2.28, 0, car);
    addBox(0.68, 0.28, 0.8, 0x10b981, 0.02, 2.24, 0, car);
    car.scale.set(0.9, 0.9, 0.9);

    const updateSize = () => {
      if (!el) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w === 0 || h === 0) return;
      const half = Math.max(14, (6 * w) / h);
      const v = (half * h) / w;
      renderer.setSize(w, h);
      camera.left = -half;
      camera.right = half;
      camera.top = v;
      camera.bottom = -v;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();

      CORRIDOR_STOPS.forEach((stop, idx) => {
        const tag = tagRefs.current[idx];
        if (!tag) return;
        const p = new THREE.Vector3(stop.x, 2.55, stop.z).project(camera);
        tag.style.left = `${((p.x + 1) / 2) * w}px`;
        tag.style.top = `${((1 - p.y) / 2) * h}px`;
      });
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

      pulseRings.forEach((ring, idx) => {
        const scale = reducedMotion.matches
          ? 1
          : 1 + 0.32 * Math.sin(ms * 0.004 + idx);
        ring.scale.set(scale, scale, 1);
      });

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    window.addEventListener('resize', updateSize);
    updateSize();
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateSize);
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
          height: 'clamp(230px, 31vw, 370px)',
          width: '100%',
          marginTop: '-22px',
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

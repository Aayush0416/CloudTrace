import { useEffect, useRef, useState, type MutableRefObject } from "react";
import * as THREE from "three";
import { buildWorld, cameraAt, clamp01, lerp, routePoint, stageAt } from "./worldMath";

export interface WorldState {
  /** 0 to 1 through the story. Written by the page on scroll. */
  progress: number;
  /** False when the world is covered by opaque sections, so it stops drawing. */
  visible: boolean;
  /** Mouse position as -1 to 1 across the window. The camera leans toward it a little. */
  px: number;
  py: number;
}

/** Soft round glow used for lime nodes and drifting dust (a cheap stand-in for a bloom pass). */
function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.35, "rgba(255,255,255,0.35)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/**
 * One persistent 3D world behind the whole story. Native page scroll is the conductor: the camera, the nodes that
 * appear, the edges that draw in, the lit route and the fix are all pure functions of `state.progress` (see worldMath.ts).
 * The mouse nudges the camera. Decorative: hidden from assistive technology, a single still frame with reduced motion,
 * a plain grid without WebGL.
 */
export default function ScrollWorld({ state, reduced, className = "" }: { state: MutableRefObject<WorldState>; reduced: boolean; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    } catch {
      setFailed(true);
      return;
    }
    const css = getComputedStyle(el);
    const col = (name: string, fb: string) => new THREE.Color(css.getPropertyValue(name).trim() || fb);
    const lime = col("--scene-pulse", "#c5f82a"), nodeC = col("--scene-node", "#6b7b90"), edgeC = col("--scene-edge", "#2a3644"), entryC = col("--type-entry", "#ffffff"), fogC = col("--scene-fog", "#05070b"), targetC = col("--color-heading", "#ffffff");
    const small = Math.min(window.innerWidth, window.innerHeight) < 640;
    const world = buildWorld(7, small ? [2, 4, 5, 5, 4, 2] : [2, 5, 7, 7, 5, 3]);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.5 : 1.75));
    renderer.setClearColor(0x000000, 0);
    Object.assign(renderer.domElement.style, { width: "100%", height: "100%", display: "block" });
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, 0.1, 120), stage = new THREE.Group();
    scene.fog = new THREE.Fog(fogC, 22, 64);
    scene.add(stage);
    const glow = glowTexture();
    const disposables: { dispose(): void }[] = [glow];

    /* nodes */
    const sph = new THREE.SphereGeometry(1, 18, 14);
    disposables.push(sph);
    const meshes = world.nodes.map((n, i) => {
      const isEntry = world.entry.includes(i), isTarget = i === world.target, isChoke = i === world.choke;
      const mat = new THREE.MeshBasicMaterial({ color: isTarget ? targetC : isEntry ? lime : nodeC, transparent: true, opacity: 0.38 });
      disposables.push(mat);
      const m = new THREE.Mesh(sph, mat);
      const base = isTarget ? 0.24 : isEntry ? 0.22 : isChoke ? 0.2 : 0.13;
      m.position.set(n.x, n.y, n.z);
      m.scale.setScalar(base);
      stage.add(m);
      return { m, mat, base, isEntry, isTarget, isChoke, onRoute: world.route.includes(i), xn: (n.x + 11) / 22 };
    });
    const glowMat = (c: THREE.Color) => new THREE.SpriteMaterial({ map: glow, color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
    const glows = world.route.concat(world.entry).filter((v, i, a) => a.indexOf(v) === i).map((i) => {
      const mat = glowMat(lime), s = new THREE.Sprite(mat);
      disposables.push(mat);
      s.position.copy(meshes[i].m.position);
      s.scale.setScalar(i === world.target ? 1.9 : 1.3);
      stage.add(s);
      return { s, mat, i };
    });
    const ringGeo = new THREE.RingGeometry(0.55, 0.62, 48), ringMat = new THREE.MeshBasicMaterial({ color: lime, transparent: true, opacity: 0, side: THREE.DoubleSide });
    disposables.push(ringGeo, ringMat);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(meshes[world.target].m.position);
    stage.add(ring);

    /* edges: every relationship, and the lit route on top */
    const seg = (pairs: [number, number][]) => new THREE.BufferGeometry().setFromPoints(pairs.flatMap(([a, b]) => [new THREE.Vector3(world.nodes[a].x, world.nodes[a].y, world.nodes[a].z), new THREE.Vector3(world.nodes[b].x, world.nodes[b].y, world.nodes[b].z)]));
    const edgeGeo = seg(world.edges), edgeMat = new THREE.LineBasicMaterial({ color: edgeC, transparent: true, opacity: 0.6 });
    // The whole cloud is always faintly there (so the first screen is not empty); the bright layer draws in over it.
    const ghostMat = new THREE.LineBasicMaterial({ color: nodeC, transparent: true, opacity: 0.24 });
    const routePairs = world.route.slice(1).map((b, i) => [world.route[i], b] as [number, number]);
    // the lit route is a row of thin beams, because WebGL lines are always one pixel wide
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), beamMat = new THREE.MeshBasicMaterial({ color: lime, transparent: true, opacity: 0 });
    const UP = new THREE.Vector3(0, 1, 0);
    const beams = routePairs.map(([a, b]) => {
      const A = new THREE.Vector3(world.nodes[a].x, world.nodes[a].y, world.nodes[a].z), D = new THREE.Vector3(world.nodes[b].x, world.nodes[b].y, world.nodes[b].z).sub(A);
      const len = D.length(), m = new THREE.Mesh(beamGeo, beamMat);
      m.quaternion.setFromUnitVectors(UP, D.clone().normalize());
      stage.add(m);
      return { m, A, D, len };
    });
    const ghostGeo = edgeGeo.clone(); // its own geometry: the bright layer's draw range must not hide it
    disposables.push(edgeGeo, ghostGeo, edgeMat, ghostMat, beamGeo, beamMat);
    stage.add(new THREE.LineSegments(ghostGeo, ghostMat), new THREE.LineSegments(edgeGeo, edgeMat));

    /* pulses travelling the route */
    const pulseMat = new THREE.MeshBasicMaterial({ color: lime, transparent: true, opacity: 0 });
    disposables.push(pulseMat);
    const pulses = [0, 1, 2].map(() => { const m = new THREE.Mesh(sph, pulseMat); m.scale.setScalar(0.1); stage.add(m); return m; });

    /* drifting dust, the page's "weather" */
    const N = small ? 260 : 620, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { pos[i * 3] = (Math.random() - 0.5) * 44; pos[i * 3 + 1] = (Math.random() - 0.5) * 18; pos[i * 3 + 2] = (Math.random() - 0.5) * 30; }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const dustMat = new THREE.PointsMaterial({ map: glow, color: lime, size: 0.22, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
    disposables.push(dustGeo, dustMat);
    const dust = new THREE.Points(dustGeo, dustMat);
    scene.add(dust);

    const tmpLook = new THREE.Vector3();
    let sx = 0, sy = 0; // the eased mouse offset
    const draw = (p: number, t: number) => {
      const s = stageAt(p), portrait = camera.aspect < 0.85;
      const cam = cameraAt(p, portrait);
      const drift = reduced ? 0 : Math.sin(t * 0.0002) * 0.3;
      camera.position.set(cam.pos[0] + drift + sx * 0.9, cam.pos[1] + drift * 0.4 - sy * 0.5, cam.pos[2]);
      camera.lookAt(tmpLook.set(...cam.look));
      const lit = s.prioritize * (1 - s.fix); // how strongly the route is lit right now
      const recede = 1 - 0.72 * lit; // everything else dims while the route is lit

      for (const n of meshes) {
        const wave = clamp01((s.discover * 1.35 - n.xn) / 0.35);
        let a = lerp(0.38, 1, wave);
        if (!n.isEntry && !n.onRoute) a *= recede;
        let scale = n.base;
        n.mat.color.copy(n.isTarget ? targetC : n.isEntry ? lime : nodeC);
        if (n.onRoute && !n.isTarget && !n.isEntry) n.mat.color.lerp(lime, lit);
        if (n.isChoke) { n.mat.color.lerp(entryC, s.fix); scale = lerp(n.base, n.base * 0.55, s.fix); a = lerp(a, 0.55, s.fix); }
        n.mat.opacity = a;
        n.m.scale.setScalar(scale);
      }
      for (const g of glows) {
        const isEntry = world.entry.includes(g.i);
        const base = isEntry ? clamp01(s.discover * 4) * (0.45 + 0.1 * Math.sin(t * 0.003)) : lit * 0.55;
        g.mat.opacity = g.i === world.target ? lit * 0.5 : base * (g.i === world.choke ? 1 - s.fix : 1);
      }
      ringMat.opacity = lit * 0.7;
      ring.scale.setScalar(1 + (reduced ? 0 : 0.18 * Math.sin(t * 0.004)));
      ring.lookAt(camera.position);

      edgeGeo.setDrawRange(0, Math.floor(s.connect * world.edges.length) * 2);
      edgeMat.opacity = lerp(0.62, 0.2, lit) + 0.12 * s.fix;
      ghostMat.opacity = 0.24 * (1 - 0.6 * lit);
      beamMat.opacity = Math.min(1, lit * 1.2);
      beams.forEach((b, k) => {
        const local = clamp01(s.prioritize * beams.length - k); // each segment draws in after the one before it
        b.m.visible = local > 0 && lit > 0.01;
        b.m.scale.set(0.045, Math.max(1e-4, b.len * local), 0.045);
        b.m.position.copy(b.A).addScaledVector(b.D, local / 2);
      });

      const on = lit > 0.35;
      pulseMat.opacity = on ? Math.min(1, lit * 1.4) : 0;
      pulses.forEach((m, k) => {
        const u = (((reduced ? 0 : t) * 0.00016 + k / 3) % 1) * Math.max(s.prioritize, 0.001);
        const q = routePoint(world, u);
        m.position.set(q[0], q[1], q[2]);
      });
      dust.rotation.y = (reduced ? 0 : t * 0.00003) + p * 0.5;
      dust.position.y = reduced ? 0 : Math.sin(t * 0.0003) * 0.4;
      dustMat.opacity = 0.4 * (1 - 0.5 * lit);
      renderer.render(scene, camera);
    };

    let cur = state.current.progress, last = performance.now();
    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = w / h < 0.85 ? 62 : 36;
      camera.updateProjectionMatrix();
      draw(reduced ? 0.66 : cur, performance.now());
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // With reduced motion the world is a single still frame with the route lit: no camera travel, no drift, no mouse.
    const tick = (t: number) => {
      if (!state.current.visible || document.hidden) { last = t; return; }
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      cur += (state.current.progress - cur) * (1 - Math.pow(0.0008, dt)); // inertia: the world eases toward the scroll position
      sx += (state.current.px - sx) * (1 - Math.pow(0.003, dt)); // and toward the mouse
      sy += (state.current.py - sy) * (1 - Math.pow(0.003, dt));
      draw(cur, t);
    };
    if (!reduced) renderer.setAnimationLoop(tick);
    document.addEventListener("visibilitychange", resize);

    return () => {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      document.removeEventListener("visibilitychange", resize);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [state, reduced]);

  return (
    <div ref={host} aria-hidden="true" className={className}>
      {failed && <div className="grid-fade h-full w-full" />}
    </div>
  );
}

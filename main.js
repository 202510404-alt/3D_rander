// ==========================================
// main.js : 씬·카메라·렌더러 초기화 및 물리/렌더 루프
// ==========================================
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b14);

const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 100);
camera.position.set(8.5, 6.5, 9.5);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
container.appendChild(renderer.domElement);

const orbit = new THREE.OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 1.5, 0);
orbit.enableDamping = true;

const transformControls = new THREE.TransformControls(camera, renderer.domElement);
transformControls.setSize(0.85);
transformControls.addEventListener('mouseDown', () => {
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }
});
scene.add(transformControls);
transformControls.addEventListener('dragging-changed', (e) => {
  orbit.enabled = !e.value;
});

scene.add(new THREE.AmbientLight(0xffffff, 0.8));
const dirLight = new THREE.DirectionalLight(0xffffff, 0.7);
dirLight.position.set(6, 12, 8);
scene.add(dirLight);

const roomMgr = new RoomManager(scene);

const state = {
  speed: 1.0,
  soundSpeed: PhysicsEngine.SPEED_OF_SOUND, // 음속 c (m/s) — 주파수(Hz)와 함께 λ = c / f 자동 반영
  damping: 1.0,
  time: 0,
  reflectionType: 'fixed', // 'fixed' (고정단 반사: 위상 반전 +π) | 'free' (자유단 반사: 위상 유지 0)
  viewMode: 'pressure',    // 'pressure' | 'interference' | 'wavelength' | 'interfPattern'
  slicePlane: 'xy',        // 'xy' | 'xz' | 'yz'
  sliceCoord: 0.0,         // 선택된 축의 단면 위치 (m)
  sliceMetric: 'wave'      // 'wave' (마루/골 순간파동) | 'interf' (보강/상쇄 간섭비)
};

let selectedObject = null;
const wallProxy = new THREE.Object3D();
scene.add(wallProxy);
let lastWallProxyPos = new THREE.Vector3();

const pressedKeys = new Set();
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'q', 'e', 'shift'].includes(k)) {
    e.stopImmediatePropagation();
    pressedKeys.add(k);
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedObject) {
    if (selectedObject.userData.type === 'obstacle') {
      roomMgr.removeObstacle(selectedObject);
      deselectObject();
    } else if (selectedObject.userData.type === 'speaker') {
      roomMgr.removeSpeaker(selectedObject);
      deselectObject();
    }
  }
}, true);
window.addEventListener('keyup', (e) => pressedKeys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => pressedKeys.clear());

const camForward = new THREE.Vector3();
const camRight = new THREE.Vector3();
const camMoveDelta = new THREE.Vector3();

function updateWASDQECamera(dt) {
  if (pressedKeys.size === 0) return;
  const forwardInput = (pressedKeys.has('w') ? 1 : 0) - (pressedKeys.has('s') ? 1 : 0);
  const rightInput = (pressedKeys.has('d') ? 1 : 0) - (pressedKeys.has('a') ? 1 : 0);
  const upInput = (pressedKeys.has('q') ? 1 : 0) - (pressedKeys.has('e') ? 1 : 0);
  if (forwardInput === 0 && rightInput === 0 && upInput === 0) return;

  const distToTarget = camera.position.distanceTo(orbit.target);
  const speed = Math.max(3.5, distToTarget * 0.75) * (pressedKeys.has('shift') ? 2.5 : 1.0) * dt;

  camera.getWorldDirection(camForward);
  camForward.y = 0;
  if (camForward.lengthSq() < 1e-6) camForward.set(0, 0, -1);
  camForward.normalize();
  camRight.crossVectors(camForward, camera.up).normalize();

  camMoveDelta.set(0, 0, 0)
    .addScaledVector(camForward, forwardInput * speed)
    .addScaledVector(camRight, rightInput * speed);
  camMoveDelta.y += upInput * speed;

  camera.position.add(camMoveDelta);
  orbit.target.add(camMoveDelta);
}

let simAccumulator = 0;
const FIXED_SIM_DT = 1 / 120;

function updatePhysicsFrame(now, scaledDt) {
  const fdtd = PhysicsEngine.fdtd;
  fdtd.updateObstacleMask(roomMgr.basePositions, roomMgr.obstacles);

  const wallProps = {};
  let refSum = 0, absSum = 0;
  roomMgr.wallDefs.forEach((w) => {
    wallProps[w.id] = { ref: w.ref, abs: w.abs };
    refSum += w.ref;
    absSum += w.abs;
  });
  const avgWallRef = refSum / roomMgr.wallDefs.length;
  const avgWallAbs = absSum / roomMgr.wallDefs.length;

  PhysicsEngine.SPEED_OF_SOUND = Math.max(50, Number(state.soundSpeed) || 343.0);

  simAccumulator = Math.min(simAccumulator + scaledDt, FIXED_SIM_DT * 6);
  while (simAccumulator >= FIXED_SIM_DT) {
    state.time += FIXED_SIM_DT;
    simAccumulator -= FIXED_SIM_DT;
    fdtd.step(roomMgr.speakers, roomMgr.basePositions, wallProps, state.damping, state.time);
  }

  if (typeof waveField3D !== 'undefined') {
    waveField3D.update(
      state.viewMode === 'wavelength',
      state.time,
      state.speed,
      state.damping,
      roomMgr.speakers,
      roomMgr.roomCorners,
      roomMgr.wallDefs
    );
  }

  if (typeof interfField3D !== 'undefined') {
    interfField3D.update(
      state.viewMode === 'interfPattern',
      state.damping,
      roomMgr.speakers,
      roomMgr.roomCorners,
      roomMgr.wallDefs
    );
  }

  const nx = fdtd.nx, ny = fdtd.ny, nz = fdtd.nz;
  const strideX = ny * nz;
  const strideY = nz;
  const pC = fdtd.pCurr;
  const rmsArr = fdtd.rmsVal;

  const micIdx = fdtd.findNearestCell(roomMgr.micMesh.position, roomMgr.basePositions);
  const micInstP = pC ? pC[micIdx] : 0;
  const micRmsP = rmsArr ? rmsArr[micIdx] : 0;
  document.getElementById('target-rms').textContent = `${micRmsP.toFixed(3)} Pa`;

  const posAttr = roomMgr.pointGeo.attributes.position;
  const colAttr = roomMgr.pointGeo.attributes.color;
  let micDispMag = 0;

  const hideBaseGrid = state.viewMode === 'wavelength' || state.viewMode === 'interfPattern';
  const wavePts = typeof waveField3D !== 'undefined' ? waveField3D.points : null;
  const interfPts = typeof interfField3D !== 'undefined' ? interfField3D.points : null;
  scene.traverse((obj) => {
    if (obj && obj.isPoints && obj !== wavePts && obj !== interfPts) {
      obj.visible = !hideBaseGrid;
    }
  });

  let maxFieldRms = 1e-4;
  if (state.viewMode !== 'pressure' && rmsArr) {
    for (let rIdx = 0; rIdx < rmsArr.length; rIdx++) {
      if (rmsArr[rIdx] > maxFieldRms) maxFieldRms = rmsArr[rIdx];
    }
  }

  for (let ix = 0; ix < nx; ix++) {
    const offX = ix * strideX;
    for (let iy = 0; iy < ny; iy++) {
      const offXY = offX + iy * strideY;
      for (let iz = 0; iz < nz; iz++) {
        const i = offXY + iz;
        const bx = roomMgr.basePositions[i * 3];
        const by = roomMgr.basePositions[i * 3 + 1];
        const bz = roomMgr.basePositions[i * 3 + 2];
        const instP = pC[i];

        const gx = (ix > 0 && ix < nx - 1) ? (pC[i - strideX] - pC[i + strideX]) * 0.5 : 0;
        const gy = (iy > 0 && iy < ny - 1) ? (pC[i - strideY] - pC[i + strideY]) * 0.5 : 0;
        const gz = (iz > 0 && iz < nz - 1) ? (pC[i - 1] - pC[i + 1]) * 0.5 : 0;

        const dispGain = 0.024;
        let dispX = gx * dispGain;
        let dispY = gy * dispGain;
        let dispZ = gz * dispGain;

        const mag = Math.hypot(dispX, dispY, dispZ);
        if (mag > 0.025) {
          const sc = 0.025 / mag;
          dispX *= sc; dispY *= sc; dispZ *= sc;
        }
        if (i === micIdx) micDispMag = Math.hypot(dispX, dispY, dispZ);

        posAttr.setXYZ(i, bx + dispX, by + dispY, bz + dispZ);

        if (state.viewMode === 'pressure') {
          const pressSens = 0.55;
          const normP = Math.max(-1, Math.min(1, instP / pressSens));
          if (normP >= 0) {
            colAttr.setXYZ(i, 0.12 + 0.88 * normP, 0.16 + 0.06 * normP, 0.24 - 0.04 * normP);
          } else {
            const neg = -normP;
            colAttr.setXYZ(i, 0.12 + 0.03 * neg, 0.16 + 0.29 * neg, 0.24 + 0.76 * neg);
          }
        } else {
          const cellRms = rmsArr ? rmsArr[i] : 0;
          const interfSens = 0.85;
          const rawT = Math.max(0, Math.min(1, cellRms / (maxFieldRms * interfSens)));
          const t = Math.pow(rawT, 0.7);
          colAttr.setXYZ(
            i,
            0.10 + 0.90 * t,
            0.18 + 0.62 * t * (1.0 - 0.25 * t),
            0.34 * (1.0 - t) + 0.12 * t
          );
        }
      }
    }
  }

  posAttr.needsUpdate = true;
  colAttr.needsUpdate = true;
  updateFormulaHUD(now, micInstP, micRmsP, micDispMag, avgWallRef, avgWallAbs);
  if (typeof updateSliceView === 'function') {
    updateSliceView(now, state.time, state.speed, state.damping);
  }
}

window.addEventListener('resize', () => {
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
});

roomMgr.initDefaultRoom(null);
const clock = new THREE.Clock();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  updateWASDQECamera(dt);
  orbit.update();
  updatePhysicsFrame(now || performance.now(), dt * state.speed);
  renderer.render(scene, camera);
}
animate(performance.now());
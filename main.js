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
  damping: 1.0,
  time: 0,
  viewMode: 'pressure' // 'pressure' | 'interference' | 'wavelength' | 'interfPattern'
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
}

<<<<<<< HEAD
=======
// ==========================================
// 자동 최적화 알고리즘 (동적 방 크기·비직교 벽면 적응형 해석해 + 경사하강법)
// ==========================================
function runOptimization(mode) {
  const statusEl = document.getElementById('opt-status');
  if (roomMgr.speakers.length < 2) {
    statusEl.innerHTML = `<span style="color:#f87171;">최소 2개 이상의 음원을 먼저 추가해주세요!</span>`;
    return;
  }

  statusEl.innerHTML = `<span style="color:#38bdf8;">변형된 공간 기하학 분석 및 경사하강법 수렴 중...</span>`;

  setTimeout(() => {
    const mp = roomMgr.micMesh.position;
    const c = roomMgr.roomCorners;

    // 1. 현재 변형된 방의 실제 모서리 평균 길이 및 중심점 동적 산출 (1m 소형 방도 그대로 반영)
    const lenX = (c[0].distanceTo(c[1]) + c[3].distanceTo(c[2]) + c[4].distanceTo(c[5]) + c[7].distanceTo(c[6])) * 0.25;
    const lenY = (c[0].distanceTo(c[4]) + c[1].distanceTo(c[5]) + c[2].distanceTo(c[6]) + c[3].distanceTo(c[7])) * 0.25;
    const lenZ = (c[0].distanceTo(c[3]) + c[1].distanceTo(c[2]) + c[4].distanceTo(c[7]) + c[5].distanceTo(c[6])) * 0.25;
    const minRoomDim = Math.max(0.5, Math.min(lenX, lenY, lenZ));

    const roomCenter = new THREE.Vector3();
    for (let i = 0; i < 8; i++) roomCenter.add(c[i]);
    roomCenter.multiplyScalar(1 / 8);

    // 2. 방의 6개 변형 벽면(기울어진 벽 포함)의 안쪽 법선 평면 구성
    const wallPlanes = roomMgr.wallDefs.map(wDef => {
      const p0 = c[wDef.idx[0]];
      const p1 = c[wDef.idx[1]];
      const p2 = c[wDef.idx[2]];
      const normal = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0)).normalize();
      if (normal.dot(new THREE.Vector3().subVectors(roomCenter, p0)) < 0) normal.negate();
      return { point: p0, normal };
    });

    // 임의의 좌표를 기울어진 방 벽면 안쪽(여백 margin)으로 강제 보정하는 함수
    const wallMargin = Math.min(0.45, minRoomDim * 0.12);
    const clampInsideRoom = (pos) => {
      for (let i = 0; i < wallPlanes.length; i++) {
        const { point, normal } = wallPlanes[i];
        const signedDist = new THREE.Vector3().subVectors(pos, point).dot(normal);
        if (signedDist < wallMargin) {
          pos.addScaledVector(normal, wallMargin - signedDist);
        }
      }
      return pos;
    };

    // 3. 마이크 메쉬(0.10m 큐브 -> 대각 반경 ~0.087m) + 음원 반경(0.055m) 기반 실제 비충돌 최소 거리
    const micParams = roomMgr.micMesh.geometry && roomMgr.micMesh.geometry.parameters;
    const micHalfMax = micParams
      ? Math.hypot(micParams.width || 0.1, micParams.height || 0.1, micParams.depth || 0.1) * 0.5
      : 0.087;
    const spkRadius1 = (roomMgr.speakers[0].geometry && roomMgr.speakers[0].geometry.parameters && roomMgr.speakers[0].geometry.parameters.radius) || 0.055;
    const spkRadius2 = (roomMgr.speakers[1].geometry && roomMgr.speakers[1].geometry.parameters && roomMgr.speakers[1].geometry.parameters.radius) || 0.055;

    const minMicDist1 = micHalfMax + spkRadius1 + 0.015;
    const minMicDist2 = micHalfMax + spkRadius2 + 0.015;
    const minMicDist = Math.max(minMicDist1, minMicDist2);
    const minSepDist = Math.max(spkRadius1 + spkRadius2 + 0.02, minRoomDim * 0.14);
    const baseRadius = Math.max(minMicDist + 0.05, minRoomDim * 0.26);

    // 스피커가 마이크 메쉬와 겹치지 않도록 바깥으로 강제 밀어내는 함수
    const keepClearOfMic = (pos, minDist) => {
      const offset = new THREE.Vector3().subVectors(pos, mp);
      const dist = offset.length();
      if (dist < minDist) {
        if (dist < 1e-5) offset.set(1, 0, 0);
        else offset.divideScalar(dist);
        pos.copy(mp).addScaledVector(offset, minDist);
      }
      return pos;
    };

    const s1 = roomMgr.speakers[0];
    const s2 = roomMgr.speakers[1];

    const freq = s1.userData.freq || 180;
    s2.userData.freq = freq;
    const lambda = PhysicsEngine.SPEED_OF_SOUND / freq;

    const a1 = Math.max(0.1, s1.userData.amp !== undefined ? s1.userData.amp : 1.0);
    const a2 = Math.max(0.1, s2.userData.amp !== undefined ? s2.userData.amp : 1.0);

    // 4. [1단계] 다중 각도·반경·위상 후보 생성 (다양한 피크/골짜기 탐색용)
    const dirVec = new THREE.Vector3().subVectors(roomCenter, mp);
    dirVec.y = 0;
    if (dirVec.lengthSq() < 0.01) dirVec.set(1, 0, 0);
    dirVec.normalize();
    const baseAngle = Math.atan2(dirVec.z, dirVec.x);
    const basePhase1 = s1.userData.phase || 0;

    const placePairAt = (angleRad, r1Val, r2Val, phase2Val) => {
      const cosA = Math.cos(angleRad);
      const sinA = Math.sin(angleRad);
      s1.position.set(mp.x - cosA * r1Val, s1.position.y, mp.z - sinA * r1Val);
      s2.position.set(mp.x + cosA * r2Val, s2.position.y, mp.z + sinA * r2Val);
      keepClearOfMic(s1.position, minMicDist1);
      keepClearOfMic(s2.position, minMicDist2);
      clampInsideRoom(s1.position);
      clampInsideRoom(s2.position);
      keepClearOfMic(s1.position, minMicDist1);
      keepClearOfMic(s2.position, minMicDist2);
      s2.userData.phase = ((phase2Val % 360) + 360) % 360;
    };

    const candidateSeeds = [];
    const angleOffsets = [0, Math.PI * 0.25, Math.PI * 0.5, Math.PI * 0.75];
    const radiusScales = [0.7, 1.0, 1.35];

    for (let aIdx = 0; aIdx < angleOffsets.length; aIdx++) {
      const ang = baseAngle + angleOffsets[aIdx];
      for (let rIdx = 0; rIdx < radiusScales.length; rIdx++) {
        const scR = radiusScales[rIdx];
        if (mode === 'boost') {
          const rVal = Math.max(minMicDist + 0.05, baseRadius * scR);
          candidateSeeds.push({ ang, r1: rVal, r2: rVal, p2: basePhase1 });
        } else {
          let r1T = Math.max(minMicDist1 + 0.05, baseRadius * scR);
          let r2T = r1T * (a2 / a1);
          if (r2T < minMicDist2) {
            const fix = minMicDist2 / r2T;
            r1T *= fix;
            r2T *= fix;
          }
          placePairAt(ang, r1T, r2T, 0);
          const actualR1 = mp.distanceTo(s1.position);
          const actualR2 = mp.distanceTo(s2.position);
          const pathPhaseDeg = (((actualR1 - actualR2) / lambda) * 360) % 360;
          const p2Cancel = Math.round((basePhase1 + pathPhaseDeg + 180 + 720) % 360);
          candidateSeeds.push({ ang, r1: r1T, r2: r2T, p2: p2Cancel });
        }
      }
    }

    // 5. [2단계] 후보별 경사하강법 수렴 후 가장 높은 피크(최저 손실) 채택
    const evaluateLoss = () => {
      const rms = PhysicsEngine.evaluateAnalyticalRMS(
        mp.x, mp.y, mp.z, roomMgr.speakers, roomMgr.obstacles, roomMgr.roomCorners, roomMgr.wallDefs
      );
      const sep = s1.position.distanceTo(s2.position);
      const sepPenalty = sep < minSepDist ? (minSepDist - sep) * 4.0 : 0;

      const d1 = s1.position.distanceTo(mp);
      const d2 = s2.position.distanceTo(mp);
      const micPenalty =
        (d1 < minMicDist1 ? (minMicDist1 - d1) * 12.0 : 0) +
        (d2 < minMicDist2 ? (minMicDist2 - d2) * 12.0 : 0);

      return (mode === 'boost' ? -rms : rms) + sepPenalty + micPenalty;
    };

    const eps = Math.max(0.01, minRoomDim * 0.005);
    const maxIters = 110;
    let bestResult = null;

    for (let cIdx = 0; cIdx < candidateSeeds.length; cIdx++) {
      const seed = candidateSeeds[cIdx];
      placePairAt(seed.ang, seed.r1, seed.r2, seed.p2);
      let lr = Math.max(0.035, minRoomDim * 0.03);

      for (let step = 0; step < maxIters; step++) {
        const currentLoss = evaluateLoss();
        const targets = [
          { obj: s1.position, key: 'x', delta: eps },
          { obj: s1.position, key: 'z', delta: eps },
          { obj: s2.position, key: 'x', delta: eps },
          { obj: s2.position, key: 'z', delta: eps },
          { obj: s2.userData, key: 'phase', delta: 2.0 }
        ];

        const grads = [];
        for (let t = 0; t < targets.length; t++) {
          const item = targets[t];
          const orig = item.obj[item.key];
          item.obj[item.key] = orig + item.delta;
          const lossPlus = evaluateLoss();
          item.obj[item.key] = orig;
          grads.push((lossPlus - currentLoss) / item.delta);
        }

        const backup = [s1.position.clone(), s2.position.clone(), s2.userData.phase];

        for (let t = 0; t < targets.length; t++) {
          const item = targets[t];
          const stepScale = item.key === 'phase' ? lr * 45 : lr;
          const nextVal = item.obj[item.key] - stepScale * grads[t];
          item.obj[item.key] = item.key === 'phase'
            ? ((nextVal % 360) + 360) % 360
            : nextVal;
        }
        clampInsideRoom(s1.position);
        clampInsideRoom(s2.position);
        keepClearOfMic(s1.position, minMicDist1);
        keepClearOfMic(s2.position, minMicDist2);
        clampInsideRoom(s1.position);
        clampInsideRoom(s2.position);

        if (evaluateLoss() > currentLoss) {
          s1.position.copy(backup[0]);
          s2.position.copy(backup[1]);
          s2.userData.phase = backup[2];
          lr *= 0.5;
        }
        if (lr < 0.001) break;
      }

      s2.userData.phase = Math.round(s2.userData.phase) % 360;
      const finalLoss = evaluateLoss();
      if (!bestResult || finalLoss < bestResult.loss) {
        bestResult = {
          loss: finalLoss,
          s1Pos: s1.position.clone(),
          s2Pos: s2.position.clone(),
          phase2: s2.userData.phase
        };
      }
    }

    if (bestResult) {
      s1.position.copy(bestResult.s1Pos);
      s2.position.copy(bestResult.s2Pos);
      s2.userData.phase = bestResult.phase2;
    }
    if (selectedObject === s1 || selectedObject === s2) selectObject(selectedObject);

    // FDTD 파동 필드 리셋 후 360스텝 전파(워밍업: 반사파 형성 및 RMS 지수이동평균 수렴 확보)
    const fdtd = PhysicsEngine.fdtd;
    fdtd.resetFields();
    const wallProps = {};
    roomMgr.wallDefs.forEach(w => { wallProps[w.id] = { ref: w.ref, abs: w.abs }; });
    for (let wStep = 0; wStep < 360; wStep++) {
      state.time += FIXED_SIM_DT;
      fdtd.step(roomMgr.speakers, roomMgr.basePositions, wallProps, state.damping, state.time);
    }

    const r1 = mp.distanceTo(s1.position);
    const r2 = mp.distanceTo(s2.position);
    const label = mode === 'boost' ? '보강 간섭 최적화' : '상쇄 간섭 최적화';
    statusEl.innerHTML = `<strong style="color:#34d399;">[${label} 수렴 완료]</strong> Δr = <strong>${Math.abs(r1 - r2).toFixed(2)} m</strong>, 위상 <strong>${s2.userData.phase}°</strong> (동적 경계 경사하강법)`;
  }, 30);
}

// ==========================================
// 기본 UI 이벤트 연결
// ==========================================
bindSliderAndNumber('slider-global-ref', 'num-global-ref', (val) => {
  const ref = THREE.MathUtils.clamp(val, 0, 99) / 100;
  roomMgr.wallDefs.forEach(w => w.ref = ref);
  if (selectedObject && selectedObject.userData.type === 'wall') selectObject(selectedObject);
  else roomMgr.rebuildRoomGeometry(null);
});
bindSliderAndNumber('slider-speed', 'num-speed', (val) => {
  state.speed = Math.max(0, val);
});
bindSliderAndNumber('slider-damping', 'num-damping', (val) => {
  state.damping = THREE.MathUtils.clamp(val, 0, 20);
});

document.getElementById('btn-add-spk').addEventListener('click', () => {
  const spk = roomMgr.addSpeaker();
  selectObject(spk);
});
document.getElementById('btn-add-obs').addEventListener('click', () => {
  const obs = roomMgr.addObstacle();
  selectObject(obs);
});
document.getElementById('btn-reset-room').addEventListener('click', () => {
  while (roomMgr.obstacles.length > 0) roomMgr.removeObstacle(roomMgr.obstacles[0]);
  while (roomMgr.speakers.length > 0) roomMgr.removeSpeaker(roomMgr.speakers[0]);
  roomMgr.spkCounter = 1;
  roomMgr.obsCounter = 1;
  roomMgr.micMesh.position.set(0.0, 0.5, 0.0);
  deselectObject();
  roomMgr.initDefaultRoom(null);
});

document.getElementById('btn-opt-boost').addEventListener('click', () => runOptimization('boost'));
document.getElementById('btn-opt-cancel').addEventListener('click', () => runOptimization('cancel'));

>>>>>>> 0a9f2d114a091a1ab62c5d50f0c193ae58160f5e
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
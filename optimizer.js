// ==========================================
// optimizer.js : 동적 방 크기·비직교 벽면 적응형 보강/상쇄 간섭 최적화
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

    const lenX = (c[0].distanceTo(c[1]) + c[3].distanceTo(c[2]) + c[4].distanceTo(c[5]) + c[7].distanceTo(c[6])) * 0.25;
    const lenY = (c[0].distanceTo(c[4]) + c[1].distanceTo(c[5]) + c[2].distanceTo(c[6]) + c[3].distanceTo(c[7])) * 0.25;
    const lenZ = (c[0].distanceTo(c[3]) + c[1].distanceTo(c[2]) + c[4].distanceTo(c[7]) + c[5].distanceTo(c[6])) * 0.25;
    const minRoomDim = Math.max(0.5, Math.min(lenX, lenY, lenZ));

    const roomCenter = new THREE.Vector3();
    for (let i = 0; i < 8; i++) roomCenter.add(c[i]);
    roomCenter.multiplyScalar(1 / 8);

    const wallPlanes = roomMgr.wallDefs.map((wDef) => {
      const p0 = c[wDef.idx[0]];
      const p1 = c[wDef.idx[1]];
      const p2 = c[wDef.idx[2]];
      const normal = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0)).normalize();
      if (normal.dot(new THREE.Vector3().subVectors(roomCenter, p0)) < 0) normal.negate();
      return { point: p0, normal };
    });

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

    const dirVec = new THREE.Vector3().subVectors(roomCenter, mp);
    dirVec.y = 0;
    if (dirVec.lengthSq() < 0.01) dirVec.set(1, 0, 0);
    dirVec.normalize();
    const baseAngle = Math.atan2(dirVec.z, dirVec.x);
    const basePhase1 = s1.userData.phase || 0;
    const ySpan = Math.max(0.05, lenY * 0.28);

    const enforceConstraints = () => {
      clampInsideRoom(s1.position);
      clampInsideRoom(s2.position);
      keepClearOfMic(s1.position, minMicDist1);
      keepClearOfMic(s2.position, minMicDist2);
      clampInsideRoom(s1.position);
      clampInsideRoom(s2.position);
    };

    const placeSeed = (angleRad, r1Val, r2Val, y1Val, y2Val, phase2Val) => {
      const cosA = Math.cos(angleRad);
      const sinA = Math.sin(angleRad);
      s1.position.set(mp.x - cosA * r1Val, y1Val, mp.z - sinA * r1Val);
      s2.position.set(mp.x + cosA * r2Val, y2Val, mp.z + sinA * r2Val);
      enforceConstraints();
      s2.userData.phase = ((phase2Val % 360) + 360) % 360;
    };

    const candidateSeeds = [];
    const angleOffsets = [0, Math.PI * 0.25, Math.PI * 0.5, Math.PI * 0.75];
    const radiusScales = [0.65, 1.0, 1.4];
    const yPairs = [
      [mp.y, mp.y],
      [mp.y + ySpan, mp.y - ySpan],
      [mp.y - ySpan, mp.y + ySpan]
    ];

    for (let aIdx = 0; aIdx < angleOffsets.length; aIdx++) {
      const ang = baseAngle + angleOffsets[aIdx];
      for (let rIdx = 0; rIdx < radiusScales.length; rIdx++) {
        const scR = radiusScales[rIdx];
        for (let yIdx = 0; yIdx < yPairs.length; yIdx++) {
          const [y1T, y2T] = yPairs[yIdx];
          if (mode === 'boost') {
            const rVal = Math.max(minMicDist + 0.05, baseRadius * scR);
            candidateSeeds.push({ ang, r1: rVal, r2: rVal, y1: y1T, y2: y2T, p2: basePhase1 });
          } else {
            let r1T = Math.max(minMicDist1 + 0.05, baseRadius * scR);
            let r2T = r1T * (a2 / a1);
            if (r2T < minMicDist2) {
              const fix = minMicDist2 / r2T;
              r1T *= fix;
              r2T *= fix;
            }
            placeSeed(ang, r1T, r2T, y1T, y2T, 0);
            const actualR1 = mp.distanceTo(s1.position);
            const actualR2 = mp.distanceTo(s2.position);
            const pathPhaseDeg = (((actualR1 - actualR2) / lambda) * 360) % 360;
            const p2Cancel = Math.round((basePhase1 + pathPhaseDeg + 180 + 720) % 360);
            candidateSeeds.push({ ang, r1: r1T, r2: r2T, y1: y1T, y2: y2T, p2: p2Cancel });
          }
        }
      }
    }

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
    const maxIters = 95;
    let bestResult = null;

    const targets = [
      { obj: s1.position, key: 'x', delta: eps, isPhase: false },
      { obj: s1.position, key: 'y', delta: eps, isPhase: false },
      { obj: s1.position, key: 'z', delta: eps, isPhase: false },
      { obj: s2.position, key: 'x', delta: eps, isPhase: false },
      { obj: s2.position, key: 'y', delta: eps, isPhase: false },
      { obj: s2.position, key: 'z', delta: eps, isPhase: false },
      { obj: s2.userData, key: 'phase', delta: 2.0, isPhase: true }
    ];

    for (let cIdx = 0; cIdx < candidateSeeds.length; cIdx++) {
      const seed = candidateSeeds[cIdx];
      placeSeed(seed.ang, seed.r1, seed.r2, seed.y1, seed.y2, seed.p2);
      let lr = Math.max(0.035, minRoomDim * 0.03);

      for (let step = 0; step < maxIters; step++) {
        const currentLoss = evaluateLoss();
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
          const stepScale = item.isPhase ? lr * 45 : lr;
          const nextVal = item.obj[item.key] - stepScale * grads[t];
          item.obj[item.key] = item.isPhase
            ? ((nextVal % 360) + 360) % 360
            : nextVal;
        }
        enforceConstraints();

        if (evaluateLoss() > currentLoss) {
          s1.position.copy(backup[0]);
          s2.position.copy(backup[1]);
          s2.userData.phase = backup[2];

          let improved = false;
          const trialPosStep = Math.max(0.015, lr * 0.6);
          const trialPhaseStep = 12;
          for (let t = 0; t < targets.length && !improved; t++) {
            const item = targets[t];
            const baseVal = item.obj[item.key];
            const dVal = item.isPhase ? trialPhaseStep : trialPosStep;
            for (const dir of [-1, 1]) {
              const candVal = baseVal + dir * dVal;
              item.obj[item.key] = item.isPhase
                ? ((candVal % 360) + 360) % 360
                : candVal;
              enforceConstraints();
              if (evaluateLoss() < currentLoss - 1e-5) {
                improved = true;
                break;
              }
              item.obj[item.key] = baseVal;
              s1.position.copy(backup[0]);
              s2.position.copy(backup[1]);
              s2.userData.phase = backup[2];
            }
          }

          if (!improved) {
            lr *= 0.55;
          }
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

    const fdtd = PhysicsEngine.fdtd;
    fdtd.resetFields();
    const wallProps = {};
    roomMgr.wallDefs.forEach((w) => { wallProps[w.id] = { ref: w.ref, abs: w.abs }; });
    for (let wStep = 0; wStep < 600; wStep++) {
      state.time += FIXED_SIM_DT;
      fdtd.step(roomMgr.speakers, roomMgr.basePositions, wallProps, state.damping, state.time);
    }

    const r1 = mp.distanceTo(s1.position);
    const r2 = mp.distanceTo(s2.position);
    const label = mode === 'boost' ? '보강 간섭 최적화' : '상쇄 간섭 최적화';
    statusEl.innerHTML = `<strong style="color:#34d399;">[${label} 수렴 완료]</strong> Δr = <strong>${Math.abs(r1 - r2).toFixed(2)} m</strong>, 위상 <strong>${s2.userData.phase}°</strong> (동적 경계 경사하강법)`;
  }, 30);
}
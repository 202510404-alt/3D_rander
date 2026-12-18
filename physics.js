// ==========================================
// physics.js : 3D FDTD 파동 방정식 (Mur 흡수 경계 조건 + 반사·흡수·투과 분리 엔진)
// ==========================================
class WaveFDTDSolver {
  constructor() {
    this.nx = 0;
    this.ny = 0;
    this.nz = 0;
    this.total = 0;

    this.pCurr = null;    // 현재 음압 P(t)
    this.pPrev = null;    // 이전 스텝 음압 P(t - dt)
    this.pNext = null;    // 다음 스텝 음압 P(t + dt)
    this.pSqSum = null;   // RMS 계산용 음압 제곱 누적
    this.rmsVal = null;   // 계산된 실효 음압 P_rms
    this.obsTrans = null; // 장애물 셀 투과 계수 T = max(0, 1 - R - A)
    this.obsRef = null;   // 장애물 셀 반사 계수 R
    this.obsAbs = null;   // 장애물 셀 흡수 계수 A
    this.rmsSamples = 0;
  }

  resize(nx, ny, nz) {
    if (this.nx === nx && this.ny === ny && this.nz === nz) return;
    this.nx = nx;
    this.ny = ny;
    this.nz = nz;
    this.total = nx * ny * nz;

    this.pCurr = new Float32Array(this.total);
    this.pPrev = new Float32Array(this.total);
    this.pNext = new Float32Array(this.total);
    this.pSqSum = new Float32Array(this.total);
    this.rmsVal = new Float32Array(this.total);
    this.obsTrans = new Float32Array(this.total).fill(1.0);
    this.obsRef = new Float32Array(this.total).fill(0.0);
    this.obsAbs = new Float32Array(this.total).fill(0.0);
    this.rmsSamples = 0;
  }

  resetFields() {
    if (!this.pCurr) return;
    this.pCurr.fill(0);
    this.pPrev.fill(0);
    this.pNext.fill(0);
    this.pSqSum.fill(0);
    this.rmsVal.fill(0);
    this.rmsSamples = 0;
  }

  // 장애물 박스 내부 격자 셀의 반사(R), 흡수(A), 투과(T = 1 - R - A) 계수 갱신
  updateObstacleMask(basePositions, obstacles) {
    if (!this.obsTrans) return;
    this.obsTrans.fill(1.0);
    this.obsRef.fill(0.0);
    this.obsAbs.fill(0.0);
    if (obstacles.length === 0) return;

    const boxes = obstacles.map(o => {
      const r = o.userData.ref !== undefined ? o.userData.ref : 0.85;
      const a = o.userData.abs !== undefined ? o.userData.abs : 0.15;
      const t = Math.max(0, 1.0 - r - a);
      return {
        minX: o.position.x - o.scale.x * 0.5,
        maxX: o.position.x + o.scale.x * 0.5,
        minY: o.position.y - o.scale.y * 0.5,
        maxY: o.position.y + o.scale.y * 0.5,
        minZ: o.position.z - o.scale.z * 0.5,
        maxZ: o.position.z + o.scale.z * 0.5,
        ref: r,
        abs: a,
        trans: t
      };
    });

    for (let i = 0; i < this.total; i++) {
      const x = basePositions[i * 3];
      const y = basePositions[i * 3 + 1];
      const z = basePositions[i * 3 + 2];

      for (let b = 0; b < boxes.length; b++) {
        const box = boxes[b];
        if (x >= box.minX && x <= box.maxX &&
            y >= box.minY && y <= box.maxY &&
            z >= box.minZ && z <= box.maxZ) {
          this.obsRef[i] = Math.max(this.obsRef[i], box.ref);
          this.obsAbs[i] = Math.max(this.obsAbs[i], box.abs);
          this.obsTrans[i] *= box.trans;
        }
      }
    }
  }

  // 가장 가까운 격자 인덱스 찾기 (음원 주입 및 마이크 측정용)
  findNearestCell(pos, basePositions) {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < this.total; i++) {
      const dx = basePositions[i * 3] - pos.x;
      const dy = basePositions[i * 3 + 1] - pos.y;
      const dz = basePositions[i * 3 + 2] - pos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  // 3D 파동 방정식 1스텝 적분: ∂²P/∂t² = c²∇²P - γ(∂P/∂t) + Mur 1차 흡수 경계 조건
  step(speakers, basePositions, wallProps, dampingRatio, simTime) {
    const nx = this.nx, ny = this.ny, nz = this.nz;
    if (nx < 3 || ny < 3 || nz < 3) return;

    const pC = this.pCurr;
    const pP = this.pPrev;
    const pN = this.pNext;
    const oTrans = this.obsTrans;
    const oRef = this.obsRef;
    const oAbs = this.obsAbs;

    // 1m 단위 기준 격자 간격 dx(m) 및 3D FDTD 안정성 Courant 수(c * dt / dx_sim <= 1/sqrt(3) ≈ 0.577)
    const dxMeters = PhysicsEngine.GRID_SPACING;
    const c = Math.max(50, PhysicsEngine.SPEED_OF_SOUND || 343.0);
    const courant = Math.min(0.52, (c * (1 / 120)) / dxMeters) || 0.52;
    const courantSq = courant * courant;
    // Mur's 1st-order Absorbing Boundary Condition 계수: (c*dt - dx) / (c*dt + dx)
    const murCoeff = (courant - 1.0) / (courant + 1.0);
    const damp = Math.max(0, Math.min(0.08, dampingRatio * 0.004));

    const strideX = ny * nz;
    const strideY = nz;

    // 1. 내부 셀 (1 .. n-2) 파동 전파 및 장애물 반사·흡수·투과 계산
    for (let ix = 1; ix < nx - 1; ix++) {
      const offX = ix * strideX;
      for (let iy = 1; iy < ny - 1; iy++) {
        const offXY = offX + iy * strideY;
        for (let iz = 1; iz < nz - 1; iz++) {
          const idx = offXY + iz;
          const tSelf = oTrans[idx];

          // 완전 차폐 장애물 내부 (T ≈ 0)
          if (tSelf < 0.002) {
            pN[idx] = 0;
            continue;
          }

          const centerP = pC[idx];

          // 인접 셀이 장애물일 때: 투과율(T)만큼만 건너오고, 반사율(R)만큼은 경계면에서 반사(Neumann)
          const getNeighbor = (nIdx) => {
            const tN = oTrans[nIdx];
            if (tN >= 0.999) return pC[nIdx];
            const rN = oRef[nIdx];
            // 투과 성분 + 경계면 반사 성분 (흡수 성분 A는 자연 소멸)
            return pC[nIdx] * tN + centerP * rN;
          };

          const pXm = getNeighbor(idx - strideX);
          const pXp = getNeighbor(idx + strideX);
          const pYm = getNeighbor(idx - strideY);
          const pYp = getNeighbor(idx + strideY);
          const pZm = getNeighbor(idx - 1);
          const pZp = getNeighbor(idx + 1);

          const laplacian = (pXm + pXp + pYm + pYp + pZm + pZp) - 6.0 * centerP;

          // 장애물 내부(반투과 흡음재)를 지날 때는 흡수율(A)만큼 에너지 추가 감쇠
          const localDamp = damp + oAbs[idx] * 0.35;
          const nextVal = (2.0 * centerP - pP[idx] * (1.0 - localDamp) + courantSq * laplacian) / (1.0 + localDamp);
          pN[idx] = Math.max(-14.0, Math.min(14.0, nextVal));
        }
      }
    }

    // 2. 6개 외벽 경계면 처리: 반사율(R)만큼 Neumann 반사 + (1 - R)만큼 Mur 무반사 흡수 유출!
    // (R = 0%일 때 100% Mur 흡수 경계로 작동해 파동이 튕기지 않고 즉시 밖으로 빠져나감)
    const applyBoundaryFace = (ix, iy, iz, inIx, inIy, inIz, refR) => {
      const bIdx = ix * strideX + iy * strideY + iz;
      const inIdx = inIx * strideX + inIy * strideY + inIz;

      if (oTrans[bIdx] < 0.002) {
        pN[bIdx] = 0;
        return;
      }

      const isFreeEnd = typeof state !== 'undefined' && state.reflectionType === 'free';
      // Mur 흡수파 (벽을 통과/흡수되어 사라지는 파동)
      const pAbsorb = pC[inIdx] + murCoeff * (pN[inIdx] - pC[bIdx]);
      // 고정단 반사: 위상 반전(-pN[inIdx]), 자유단 반사: 위상 유지(+pN[inIdx])
      const pReflect = isFreeEnd ? pN[inIdx] : -pN[inIdx];

      pN[bIdx] = refR * pReflect + (1.0 - refR) * pAbsorb;
    };

    const rL = wallProps.left.ref,  rR = wallProps.right.ref;
    const rF = wallProps.floor.ref, rC = wallProps.ceil.ref;
    const rB = wallProps.back.ref,  rFr = wallProps.front.ref;

    // X 경계 (Left, Right)
    for (let iy = 1; iy < ny - 1; iy++) {
      for (let iz = 1; iz < nz - 1; iz++) {
        applyBoundaryFace(0, iy, iz, 1, iy, iz, rL);
        applyBoundaryFace(nx - 1, iy, iz, nx - 2, iy, iz, rR);
      }
    }
    // Y 경계 (Floor, Ceiling)
    for (let ix = 1; ix < nx - 1; ix++) {
      for (let iz = 1; iz < nz - 1; iz++) {
        applyBoundaryFace(ix, 0, iz, ix, 1, iz, rF);
        applyBoundaryFace(ix, ny - 1, iz, ix, ny - 2, iz, rC);
      }
    }
    // Z 경계 (Back, Front)
    for (let ix = 1; ix < nx - 1; ix++) {
      for (let iy = 1; iy < ny - 1; iy++) {
        applyBoundaryFace(ix, iy, 0, ix, iy, 1, rB);
        applyBoundaryFace(ix, iy, nz - 1, ix, iy, nz - 2, rFr);
      }
    }

    // 3. 음원(스피커) 파동 주입 (고정 시간 간격 dt 기준 정규화 -> 배속과 무관하게 일정 진폭 유지)
    for (let s = 0; s < speakers.length; s++) {
      const spk = speakers[s];
      const cellIdx = this.findNearestCell(spk.position, basePositions);
      const freq = spk.userData.freq || 180;
      const phaseRad = ((spk.userData.phase || 0) * Math.PI) / 180;
      const amp = spk.userData.amp !== undefined ? spk.userData.amp : 1.0;

      const omega = 2 * Math.PI * (freq / 180.0) * 3.8;
      const srcWave = amp * 2.2 * Math.sin(omega * simTime + phaseRad);
      pN[cellIdx] += srcWave * 0.45;
    }

    // 버퍼 순환 (Prev <- Curr <- Next)
    this.pPrev = pC;
    this.pCurr = pN;
    this.pNext = pP;

    // RMS 누적 갱신 (지수 이동 평균)
    const alpha = 0.045;
    for (let i = 0; i < this.total; i++) {
      const val = this.pCurr[i];
      this.pSqSum[i] = this.pSqSum[i] * (1.0 - alpha) + (val * val) * alpha;
      this.rmsVal[i] = Math.sqrt(this.pSqSum[i]);
    }
  }
}

const PhysicsEngine = {
  SPEED_OF_SOUND: 343.0, // m/s (1m 기준 물리 상수)
  GRID_SPACING: 0.27,   // m (입자 간격 및 FDTD 격자 간격 기준)
  fdtd: new WaveFDTDSolver(),

  // 최적화 알고리즘용 1/r 구면파 + 장애물 투과 + 벽면 1차 반사 근사 평가 함수
  evaluateAnalyticalRMS(px, py, pz, speakers, obstacles, roomCorners = null, wallDefs = null) {
    if (speakers.length === 0) return 0;
    const freqBins = new Map();
    const micVec = new THREE.Vector3(px, py, pz);

    // 벽면 평면 정보(점 + 단위 법선 + 반사율 ref) 준비
    const wallPlanes = [];
    if (roomCorners && roomCorners.length >= 8 && wallDefs && wallDefs.length > 0) {
      const center = new THREE.Vector3();
      for (let cIdx = 0; cIdx < 8; cIdx++) center.add(roomCorners[cIdx]);
      center.multiplyScalar(1 / 8);

      for (let w = 0; w < wallDefs.length; w++) {
        const wDef = wallDefs[w];
        const ref = wDef.ref || 0;
        if (ref <= 0.005) continue;
        const p0 = roomCorners[wDef.idx[0]];
        const p1 = roomCorners[wDef.idx[1]];
        const p2 = roomCorners[wDef.idx[2]];
        const normal = new THREE.Vector3()
          .subVectors(p1, p0)
          .cross(new THREE.Vector3().subVectors(p2, p0));
        if (normal.lengthSq() < 1e-8) continue;
        normal.normalize();
        if (normal.dot(new THREE.Vector3().subVectors(center, p0)) < 0) {
          normal.negate();
        }
        wallPlanes.push({ point: p0, normal, ref });
      }
    }

    const addContribution = (srcPos, freq, phase, effectiveAmp, fKey) => {
      const r = Math.max(0.05, srcPos.distanceTo(micVec));
      const lambda = this.SPEED_OF_SOUND / freq;
      const k = (2 * Math.PI) / lambda;
      const att = effectiveAmp / r;
      const angle = k * r + phase;

      if (!freqBins.has(fKey)) freqBins.set(fKey, { re: 0, im: 0 });
      const bin = freqBins.get(fKey);
      bin.re += att * Math.cos(angle);
      bin.im += att * Math.sin(angle);
    };

    for (let i = 0; i < speakers.length; i++) {
      const spk = speakers[i];
      const freq = spk.userData.freq || 180;
      const phase = ((spk.userData.phase || 0) * Math.PI) / 180;
      const amp = spk.userData.amp !== undefined ? spk.userData.amp : 1.0;
      const fKey = Math.round(freq * 10);

      let trans = 1.0;
      for (let o = 0; o < obstacles.length; o++) {
        const obs = obstacles[o];
        if (this.segmentIntersectsBox(spk.position.x, spk.position.y, spk.position.z, px, py, pz, obs)) {
          const rObs = obs.userData.ref !== undefined ? obs.userData.ref : 0.85;
          const aObs = obs.userData.abs !== undefined ? obs.userData.abs : 0.15;
          trans *= Math.max(0, 1.0 - rObs - aObs);
        }
      }

      // 1) 직진파 성분
      addContribution(spk.position, freq, phase, amp * trans, fKey);

      // 2) 6개 벽면 기준 거울상(Image Source) 1차 반사파 성분 반영
      for (let wp = 0; wp < wallPlanes.length; wp++) {
        const { point, normal, ref } = wallPlanes[wp];
        const signedDist = new THREE.Vector3().subVectors(spk.position, point).dot(normal);
        if (signedDist <= 0) continue;
        const reflPhaseOffset = (typeof state !== 'undefined' && state.reflectionType === 'free') ? 0 : Math.PI;
        const mirroredPos = spk.position.clone().addScaledVector(normal, -2 * signedDist);
        addContribution(mirroredPos, freq, phase + reflPhaseOffset, amp * ref * 0.75, fKey);
      }
    }

    let power = 0;
    freqBins.forEach(b => { power += b.re * b.re + b.im * b.im; });
    return Math.sqrt(power);
  },

  segmentIntersectsBox(sx, sy, sz, px, py, pz, obs) {
    const minX = obs.position.x - obs.scale.x * 0.5, maxX = obs.position.x + obs.scale.x * 0.5;
    const minY = obs.position.y - obs.scale.y * 0.5, maxY = obs.position.y + obs.scale.y * 0.5;
    const minZ = obs.position.z - obs.scale.z * 0.5, maxZ = obs.position.z + obs.scale.z * 0.5;
    const dx = px - sx, dy = py - sy, dz = pz - sz;
    let tmin = 0.0, tmax = 1.0;

    const axes = [
      [sx, dx, minX, maxX],
      [sy, dy, minY, maxY],
      [sz, dz, minZ, maxZ]
    ];
    for (let i = 0; i < 3; i++) {
      const [s, d, mn, mx] = axes[i];
      if (Math.abs(d) < 1e-6) {
        if (s < mn || s > mx) return false;
      } else {
        let t1 = (mn - s) / d, t2 = (mx - s) / d;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) return false;
      }
    }
    return true;
  }
};
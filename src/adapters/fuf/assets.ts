export function assetFallbacks(name: string): string[] {
  const s = String(name || '');
  if (!s) return [];
  const out: string[] = [];
  const push = (x: string) => {
    if (x && x !== s && !out.includes(x)) out.push(x);
  };

  const mSed = s.match(/^(.+)_seduction_(AB|AC|ABC)$/);
  if (mSed) {
    push(`${mSed[1]}_seduction_A`);
    push(`${mSed[1]}_standing`);
    return out;
  }
  const mSedA = s.match(/^(.+)_seduction_A$/);
  if (mSedA) {
    push(`${mSedA[1]}_standing`);
    return out;
  }
  const mCB = s.match(/^(.+)_creampie_bukkake_(A|AB)$/);
  if (mCB) {
    push(`${mCB[1]}_seduction_ABC`);
    push(`${mCB[1]}_creampie_A`);
    push(`${mCB[1]}_seduction_AB`);
    push(`${mCB[1]}_seduction_A`);
    push(`${mCB[1]}_standing`);
    return out;
  }
  const mC = s.match(/^(.+)_creampie_(A|AB)$/);
  if (mC) {
    if (mC[2] === 'AB') push(`${mC[1]}_creampie_A`);
    push(`${mC[1]}_seduction_AB`);
    push(`${mC[1]}_seduction_A`);
    push(`${mC[1]}_standing`);
    return out;
  }
  const mB = s.match(/^(.+)_bukkake_(A|AB)$/);
  if (mB) {
    push(`${mB[1]}_seduction_AC`);
    push(`${mB[1]}_seduction_A`);
    push(`${mB[1]}_standing`);
    return out;
  }
  const mAct = s.match(/^(.+?)_([a-z0-9_]+)_([ABCDE]+)$/);
  if (mAct) {
    const pfx = mAct[1];
    const lets = mAct[3];
    for (let k = lets.length - 1; k >= 1; k--) {
      push(`${pfx}_${mAct[2]}_${lets.slice(0, k)}`);
    }
    if (pfx.includes('_')) {
      push(`${pfx}_seduction_A`);
      push(`${pfx}_standing`);
    } else {
      push(`${pfx}_robe_standing`);
      push(`${pfx}_private_standing`);
    }
    return out;
  }
  const mStand = s.match(
    /^([a-z0-9_]+?)_(nude|collar|bitch|wedding|wedding_estrus|school|swimsuit|micro|babydoll)_standing$/,
  );
  if (mStand) {
    push(`${mStand[1]}_private_standing`);
    push(`${mStand[1]}_robe_standing`);
  }
  return out;
}


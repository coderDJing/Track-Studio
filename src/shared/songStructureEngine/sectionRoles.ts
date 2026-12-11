const isChorus = (role: number) => [40, 41, 440, 441].includes(role)
const isBuild = (role: number) => (role >= 30 && role <= 33) || (role >= 330 && role <= 333)

export function removeFill(role: number) {
  return role > 400 ? role - 400 : role > 300 ? role - 300 : role > 100 ? role - 100 : role
}

/** Refine short phrases in the context of their immediate musical neighbours. */
export function finalizeRoles(
  roles: number[],
  fills: number[],
  starts: number[],
  end: number,
  high: boolean,
  levels: number[]
) {
  const last = roles.length - 1
  const gap = (i: number) => (starts[i + 1] ?? end) - starts[i]
  for (let i = 1; i <= last; i++) {
    const v = roles[i],
      prev = roles[i - 1]
    if (gap(i) > 8 || !isChorus(v) || isChorus(prev)) continue
    if (i === last) {
      roles[i] = v < 100 ? 60 : 61
      continue
    }
    if (isChorus(roles[i + 1])) continue
    if (prev === 50) roles[i] = 50
    else if (isBuild(prev)) roles[i] = v === 40 ? 30 : 330
    else if (i === 1) roles[i] = v - (v < 100 ? 30 : 330)
  }
  if (!high) return
  for (let i = 1; i <= last; i++) {
    const v = roles[i]
    if (
      (v === 40 || v === 440) &&
      gap(i) < 32 &&
      [roles[i - 1], roles[i + 1]].some((v) => v === 41 || v === 441)
    )
      roles[i]++
  }
  for (let i = 0; i < last; i++) {
    const next = roles[i + 1]
    if (
      gap(i) <= 4 ||
      next === 50 ||
      next === 60 ||
      (gap(i + 1) <= 4 && (!isChorus(next) || !isChorus(roles[i + 2])))
    ) {
      roles[i] = removeFill(roles[i])
      fills[i] = 0
    }
  }
  for (let i = 2; i < last; i++) {
    if (
      gap(i) <= 12 &&
      (roles[i - 1] === 31 || roles[i - 1] === 331) &&
      (roles[i] === 30 || roles[i] === 330)
    )
      roles[i]++
  }
  for (let i = 1; i < last; i++)
    if (gap(i) > 68 && (roles[i] === 31 || roles[i] === 331)) roles[i]--
  if (last >= 2 && [31, 32, 33].includes(roles[last - 1])) roles[last - 1] = 30
  if (last >= 4) {
    if (!roles.slice(1, last).some(isChorus))
      for (let i = 2; i < last - 1; i++) {
        if ([31, 32, 331, 332, 333].includes(roles[i - 1]) && roles[i + 1] === 50)
          roles[i] = roles[last] === 61 ? 41 : 40
      }
    for (let i = 1; i < last; i++)
      if (levels[i] >= 0.28) {
        if (roles[i] === 32 || roles[i] === 33) roles[i] = 30
        if (roles[i] === 332 || roles[i] === 333) roles[i] = 330
      }
  }
  for (let i = 0; i < last; i++) if (fills[i]) fills[i] = Math.max(fills[i], starts[i + 1] - 4)
}

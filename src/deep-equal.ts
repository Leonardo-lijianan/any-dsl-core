function isDeepStrictEqual(left: unknown, right: unknown): boolean {
  return equalValues(left, right, new WeakMap<object, WeakSet<object>>());
}

function equalValues(
  left: unknown,
  right: unknown,
  compared: WeakMap<object, WeakSet<object>>,
): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
    return false;
  }
  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return false;

  const comparedRight = compared.get(left);
  if (comparedRight?.has(right)) return true;
  if (comparedRight) comparedRight.add(right);
  else compared.set(left, new WeakSet([right]));

  if (left instanceof Date && right instanceof Date) {
    return Object.is(left.getTime(), right.getTime());
  }
  if (left instanceof RegExp && right instanceof RegExp) {
    return left.source === right.source && left.flags === right.flags;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => equalValues(value, right[index], compared))
    );
  }
  if (left instanceof Map && right instanceof Map) {
    if (left.size !== right.size) return false;
    const unmatched = [...right.entries()];
    for (const [leftKey, leftValue] of left) {
      const matchIndex = unmatched.findIndex(
        ([rightKey, rightValue]) =>
          equalValues(leftKey, rightKey, compared) && equalValues(leftValue, rightValue, compared),
      );
      if (matchIndex < 0) return false;
      unmatched.splice(matchIndex, 1);
    }
    return true;
  }
  if (left instanceof Set && right instanceof Set) {
    if (left.size !== right.size) return false;
    const unmatched = [...right];
    for (const leftValue of left) {
      const matchIndex = unmatched.findIndex((rightValue) =>
        equalValues(leftValue, rightValue, compared),
      );
      if (matchIndex < 0) return false;
      unmatched.splice(matchIndex, 1);
    }
    return true;
  }

  const leftKeys = Reflect.ownKeys(left);
  const rightKeys = Reflect.ownKeys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key) =>
      Object.hasOwn(right, key) &&
      equalValues(
        (left as Record<PropertyKey, unknown>)[key],
        (right as Record<PropertyKey, unknown>)[key],
        compared,
      ),
  );
}

export { isDeepStrictEqual };

/**
 * How the body is held, relative to standing straight with relaxed arms.
 * Angles are in radians. Left and right are the character's own, as they are
 * for the eyes.
 */
export interface BodyPose {
  /** Tip from the hips. Positive tips the crown toward +X, like a head roll. */
  lean: number;
  /** Drop from the knees, in the same units as the face dimensions. */
  dip: number;
  /** Lift of each arm away from the body. */
  leftArm: number;
  rightArm: number;
}

export const BODY_AT_REST: Readonly<BodyPose> = {
  lean: 0,
  dip: 0,
  leftArm: 0,
  rightArm: 0,
};

/** Combine movements that happen at the same time, such as sway and a nod. */
export function addBodyPoses(
  a: Readonly<BodyPose>,
  b: Readonly<BodyPose>,
): BodyPose {
  return {
    lean: a.lean + b.lean,
    dip: a.dip + b.dip,
    leftArm: a.leftArm + b.leftArm,
    rightArm: a.rightArm + b.rightArm,
  };
}

/** Move part of the way from one pose to another; 0 stays, 1 arrives. */
export function mixBodyPoses(
  from: Readonly<BodyPose>,
  to: Readonly<BodyPose>,
  amount: number,
): BodyPose {
  const mix = (a: number, b: number) => a + (b - a) * amount;
  return {
    lean: mix(from.lean, to.lean),
    dip: mix(from.dip, to.dip),
    leftArm: mix(from.leftArm, to.leftArm),
    rightArm: mix(from.rightArm, to.rightArm),
  };
}

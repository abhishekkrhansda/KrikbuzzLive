export const bucketForRuns=runs=>runs<=5?0:runs<=10?1:2;
export function predictionPoints(predicted,actual){return predicted===actual?10:Math.abs(predicted-actual)===1?3:0}

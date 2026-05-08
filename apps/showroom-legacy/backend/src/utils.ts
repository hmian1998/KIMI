import dayjs from "dayjs";

let lastDocStamp = "";
let lastDocCounter = 0;

export function nextDocNumber(prefix: string) {
  const stamp = dayjs().format("YYYYMMDDHHmmssSSS");
  if (stamp === lastDocStamp) {
    lastDocCounter += 1;
  } else {
    lastDocStamp = stamp;
    lastDocCounter = 0;
  }
  const suffix = lastDocCounter > 0 ? String(lastDocCounter).padStart(2, "0") : "";
  return `${prefix}-${stamp}${suffix}`;
}

export function toNumber(value: unknown) {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    return Number(value);
  }
  return 0;
}

export function pakDate(date: Date) {
  return dayjs(date).format("DD-MM-YYYY");
}

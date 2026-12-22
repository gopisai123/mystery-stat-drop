const localFrontendOrigin = "http://localhost:3000";

export function getFrontendOrigins(configuredOrigins = typeof process === "undefined" ? undefined : process.env.FRONTEND_ORIGIN): string[] {
  const origins = configuredOrigins
    ?.split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return origins?.length ? origins : [localFrontendOrigin];
}

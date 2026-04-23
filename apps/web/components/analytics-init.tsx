"use client";

import { useEffect } from "react";
import { setProvider, createGA4Provider } from "@sg-today/analytics";

export function AnalyticsInit() {
  useEffect(() => {
    setProvider(createGA4Provider());
  }, []);
  return null;
}

"use client";

import { useQuery } from "@tanstack/react-query";

import { getMe } from "@/lib/api";

export function useStaff() {
  return useQuery({ queryKey: ["staff", "me"], queryFn: getMe });
}

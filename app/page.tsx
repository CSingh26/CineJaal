import type { Metadata } from "next";
import { CineJaalApp } from "./CineJaalApp";

export const metadata: Metadata = {
  title: "CineJaal — The interconnected universe of Hindi cinema",
  description:
    "Explore more than five decades of Hindi cinema through movies, artists, studios, music, and franchises in one living cinematic graph.",
};

export default function Home() {
  return <CineJaalApp />;
}

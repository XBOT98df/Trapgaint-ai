import Image from "next/image";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

export function DesktopScreenshot({
  image,
  alt,
  hero = false,
}: {
  image: string;
  alt: string;
  hero?: boolean;
}) {
  return (
    <div className={hero ? "tg-stage tg-stage-hero" : "tg-stage"}>
      <a
        href={image}
        target="_blank"
        rel="noopener"
        aria-label={`Open full-size screenshot in a new tab — ${alt}`}
        className="tg-window-frame"
      >
        <Image
          src={image}
          alt={alt}
          width={2400}
          height={1480}
          loading={hero ? "eager" : "lazy"}
          fetchPriority={hero ? "high" : "auto"}
          className="block h-auto w-full"
        />
      </a>
    </div>
  );
}

export function CursorFeaturePanel({
  title,
  description,
  linkLabel,
  href,
  image,
  alt,
  reverse = false,
}: {
  title: string;
  description: string;
  linkLabel: string;
  href: string;
  image: string;
  alt: string;
  reverse?: boolean;
}) {
  return (
    <div className="tg-card p-5 sm:p-7">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 items-center">
        <div className={`lg:col-span-4 px-2 sm:px-6 py-6 ${reverse ? "lg:order-2" : ""}`}>
          <h2 className="text-[22px] sm:text-[24px] font-normal tracking-[-0.02em] leading-[1.22] text-[var(--fg-primary)] mb-3">
            {title}
          </h2>
          <p className="text-[16px] leading-[1.55] text-[var(--fg-secondary)] mb-6">
            {description}
          </p>
          <Link
            href={href}
            className="inline-flex items-center gap-1.5 text-[14.5px] text-[var(--accent)] hover:opacity-80 transition-opacity"
          >
            <span>{linkLabel}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className={`lg:col-span-8 ${reverse ? "lg:order-1" : ""}`}>
          <DesktopScreenshot image={image} alt={alt} />
        </div>
      </div>
    </div>
  );
}

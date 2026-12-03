import React, { useState, useRef, useEffect } from "react";
import { ArrowUpRight, Play, Pause, Volume2, VolumeX, Loader2, X } from "lucide-react";
import { FaFacebookF, FaInstagram, FaYoutube } from "react-icons/fa";
import { motion } from "motion/react";
import { api } from "../../services/api";

interface VideoItem {
  id: string;
  title: string;
  description: string;
  platform: string;
  url: string;
  videoUrl: string;
  posterUrl: string;
  Icon: React.ComponentType<{ size?: number; className?: string }>;
}

const DEFAULT_INSTAGRAM_FALLBACK_POSTER = "/images/action/action-01.jpeg";

const DEFAULT_ACTION_VIDEOS: VideoItem[] = [
  {
    id: "01",
    title: "The Dube Show",
    description: "ON THE FIELD",
    platform: "Instagram",
    url: "https://www.instagram.com/",
    videoUrl: "/videos/action-01.mp4",
    posterUrl: "",
    Icon: FaInstagram,
  },
  {
    id: "02",
    title: "SKY Special",
    description: "GAME MOMENTS",
    platform: "Instagram",
    url: "https://www.instagram.com/",
    videoUrl: "/videos/action-02.mp4",
    posterUrl: "",
    Icon: FaInstagram,
  },
  {
    id: "03",
    title: "Inside the Action",
    description: "INSTAGRAM",
    platform: "Instagram",
    url: "https://www.instagram.com/p/Df96DdHEUP8/",
    videoUrl: "https://www.instagram.com/p/Df96DdHEUP8/",
    posterUrl: "",
    Icon: FaInstagram,
  },
];

const getInstagramEmbedInfo = (
  rawUrl: string
): { embedUrl: string; permalink: string; shortcode: string } | null => {
  if (!rawUrl) return null;
  const match = rawUrl.match(
    /^https?:\/\/(?:www\.)?instagram\.com\/(p|reel|reels)\/([A-Za-z0-9_-]+)/i
  );
  if (!match) return null;
  const type = match[1].toLowerCase() === "reels" ? "reel" : match[1].toLowerCase();
  const shortcode = match[2];
  return {
    shortcode,
    permalink: `https://www.instagram.com/${type}/${shortcode}/`,
    embedUrl: `https://www.instagram.com/${type}/${shortcode}/embed/`,
  };
};

const getPlatformIcon = (platform: string): React.ComponentType<{ size?: number; className?: string }> => {
  switch (platform?.toLowerCase()) {
    case "instagram":
      return FaInstagram;
    case "facebook":
      return FaFacebookF;
    case "youtube":
      return FaYoutube;
    default:
      return Play;
  }
};

const ActionVideoCard = ({ video, index }: { video: VideoItem; index: number }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null);
  const [embedState, setEmbedState] = useState<"idle" | "loading" | "loaded" | "error">("idle");

  const instagramEmbed =
    getInstagramEmbedInfo(video.videoUrl) || getInstagramEmbedInfo(video.url);
  const isInstagramPost = Boolean(
    getInstagramEmbedInfo(video.videoUrl)
  );

  const rawPoster = video.posterUrl || DEFAULT_INSTAGRAM_FALLBACK_POSTER;
  const posterSrc =
    failedPosterUrl === rawPoster ? DEFAULT_INSTAGRAM_FALLBACK_POSTER : rawPoster;

  useEffect(() => {
    if (!isInstagramPost || embedState !== "loading") return;
    const timeout = window.setTimeout(() => {
      setEmbedState((prev) => (prev === "loading" ? "error" : prev));
    }, 8000);
    return () => window.clearTimeout(timeout);
  }, [isInstagramPost, embedState]);

  const handlePosterError = () => {
    if (posterSrc !== DEFAULT_INSTAGRAM_FALLBACK_POSTER) {
      setFailedPosterUrl(rawPoster);
    }
  };

  const togglePlay = () => {
    if (isInstagramPost) {
      if (!hasInteracted || embedState === "error") {
        setHasInteracted(true);
        setEmbedState("loading");
      }
      return;
    }

    if (!videoRef.current) return;
    if (isPlaying) {
      videoRef.current.pause();
      setIsPlaying(false);
    } else {
      videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  };

  const handleCloseEmbed = (e: React.MouseEvent) => {
    e.stopPropagation();
    setHasInteracted(false);
    setEmbedState("idle");
  };

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!videoRef.current) return;
    videoRef.current.muted = !isMuted;
    setIsMuted(!isMuted);
  };

  const showingEmbed = isInstagramPost && hasInteracted && embedState !== "error";

  return (
    <motion.article
      initial={{ opacity: 0, y: 35 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{
        duration: 0.65,
        delay: index * 0.1,
        ease: [0.16, 1, 0.3, 1],
      }}
      className="group relative flex flex-col overflow-hidden border border-black/10 bg-white transition-colors duration-300 hover:border-[#FF0000]/60"
    >
      {/* Video / Embed Frame */}
      <div
        onClick={togglePlay}
        className="relative aspect-[9/14] w-full cursor-pointer overflow-hidden bg-black"
      >
        {showingEmbed && instagramEmbed ? (
          <>
            {/* Keep cover image underneath while Instagram iframe loads */}
            <img
              src={posterSrc}
              alt={video.title}
              onError={handlePosterError}
              className="h-full w-full object-cover"
            />
            <iframe
              src={instagramEmbed.embedUrl}
              title={video.title}
              allowFullScreen
              allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
              loading="lazy"
              onLoad={() => setEmbedState("loaded")}
              onError={() => setEmbedState("error")}
              className={`absolute inset-0 z-10 h-full w-full border-0 bg-black transition-opacity duration-300 ${
                embedState === "loaded" ? "opacity-100" : "opacity-0"
              }`}
            />
            {embedState === "loading" && (
              <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/50">
                <Loader2 size={28} className="animate-spin text-white" />
              </div>
            )}
            <button
              type="button"
              onClick={handleCloseEmbed}
              aria-label="Return to cover preview"
              className="absolute right-3 top-3 z-30 flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-white backdrop-blur-sm transition-colors hover:bg-[#FF0000]"
            >
              <X size={15} />
            </button>
          </>
        ) : !isInstagramPost ? (
          <video
            ref={videoRef}
            src={video.videoUrl}
            poster={video.posterUrl || undefined}
            playsInline
            loop
            muted={isMuted}
            preload="metadata"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.02]"
          />
        ) : (
          <img
            src={posterSrc}
            alt={video.title}
            width={450}
            height={700}
            loading="lazy"
            decoding="async"
            onError={handlePosterError}
            className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.02]"
          />
        )}

        {/* Ambient subtle vignette */}
        {!showingEmbed && (
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-black/20" />
        )}

        {/* Play/Pause or Embed Fallback overlay */}
        {!showingEmbed && (
          <div
            className={`absolute inset-0 flex flex-col items-center justify-center gap-3 transition-opacity duration-300 ${
              isPlaying ? "opacity-0 hover:opacity-100" : "opacity-100"
            }`}
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md transition-transform duration-300 hover:scale-110 hover:bg-[#FF0000]">
              {isPlaying ? (
                <Pause size={24} fill="currentColor" />
              ) : (
                <Play size={24} fill="currentColor" className="ml-1" />
              )}
            </div>

            {isInstagramPost && embedState === "error" && (
              <a
                href={instagramEmbed?.permalink || video.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="bg-black/80 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-white backdrop-blur-sm transition-colors hover:bg-[#FF0000]"
              >
                Open on Instagram
              </a>
            )}
          </div>
        )}

        {/* Mute button (direct MP4/WebM only) */}
        {!isInstagramPost && (
          <button
            onClick={toggleMute}
            aria-label={isMuted ? "Unmute video" : "Mute video"}
            className="absolute right-3 top-3 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-[#FF0000]"
          >
            {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
        )}

        {/* Badge */}
        {!showingEmbed && (
          <div className="absolute left-3 top-3 z-10 bg-black/80 px-2 py-1 text-[8px] font-black uppercase tracking-[0.2em] text-white backdrop-blur-sm">
            VIRAT REEL {video.id.length <= 4 ? video.id : String(index + 1).padStart(2, "0")}
          </div>
        )}
      </div>

      {/* Card information */}
      <div className="flex flex-1 flex-col justify-between p-5">
        <div>
          <p className="mb-2 text-[9px] font-bold uppercase tracking-[0.2em] text-[#FF0000]">
            {video.description}
          </p>

          <h3 className="text-xl font-black uppercase leading-none tracking-[-0.05em] text-[#080808] sm:text-2xl">
            {video.title}
            <span className="text-[#FF0000]">.</span>
          </h3>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-black/5 pt-3">
          <div className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.18em] text-black/50">
            <video.Icon size={12} />
            Watch on {video.platform}
          </div>

          <a
            href={video.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${video.title} on ${video.platform}`}
            className="flex h-8 w-8 items-center justify-center border border-black/10 transition-all duration-300 hover:border-[#FF0000] hover:bg-[#FF0000] hover:text-white"
          >
            <ArrowUpRight size={15} strokeWidth={1.5} />
          </a>
        </div>
      </div>
    </motion.article>
  );
};

const SeeItInAction = () => {
  const [actionVideos, setActionVideos] = useState<VideoItem[]>(DEFAULT_ACTION_VIDEOS);

  useEffect(() => {
    let isMounted = true;
    api
      .getActionVideos()
      .then((data) => {
        if (!isMounted) return;

        const published = Array.isArray(data)
          ? data.filter((item) => item.isPublished !== false)
          : [];

        if (published.length > 0) {
          const mapped: VideoItem[] = published.map((item, idx) => ({
            id: item.id || String(idx + 1).padStart(2, "0"),
            title: item.title,
            description: item.description,
            platform: item.platform,
            url: item.externalUrl || item.videoUrl || "https://www.instagram.com/",
            videoUrl: item.videoUrl,
            posterUrl: item.posterUrl || "",
            Icon: getPlatformIcon(item.platform),
          }));
          setActionVideos(mapped);
        } else {
          setActionVideos(DEFAULT_ACTION_VIDEOS);
        }
      })
      .catch((err) => {
        console.warn("[SeeItInAction] Failed to load action videos:", err);
        if (isMounted) {
          setActionVideos(DEFAULT_ACTION_VIDEOS);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  if (actionVideos.length === 0) {
    return null;
  }

  return (
    <section
      id="see-it-in-action"
      className="
        relative overflow-hidden bg-[#F5F5F2]
        px-5 py-16 text-[#080808]
        sm:px-8 sm:py-20 lg:px-10 lg:py-24
      "
    >
      {/* Background number */}
      <div
        aria-hidden="true"
        className="
          pointer-events-none absolute right-[-10px] top-1/2
          -translate-y-1/2 select-none
          text-[clamp(10rem,22vw,22rem)]
          font-black leading-none tracking-[-0.1em]
          text-black/[0.045]
        "
      >
        07
      </div>

      <div className="relative z-10 mx-auto max-w-7xl">
        {/* Header */}
        <div className="grid gap-8 lg:grid-cols-[1fr_320px] lg:items-end">
          <div>
            <motion.p
              initial={{ opacity: 0, x: -20 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true, amount: 0.5 }}
              transition={{ duration: 0.6 }}
              className="
                mb-4 flex items-center gap-3
                text-[11px] font-bold uppercase
                tracking-[0.35em] text-[#FF0000] sm:text-xs
              "
            >
              <span className="h-px w-10 bg-[#FF0000]" />
              VIRAT / IN MOTION
            </motion.p>

            <div className="overflow-hidden">
              <motion.h2
                initial={{ opacity: 0, y: 40 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{
                  duration: 0.9,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="
                  text-[clamp(3rem,9vw,6rem)]
                  font-black uppercase leading-[0.82]
                  tracking-[-0.075em] text-[#080808]
                "
              >
                See it
                <br />
                <span>
                  in action<span className="text-[#FF0000]">.</span>
                </span>
              </motion.h2>
            </div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.5 }}
            transition={{ duration: 0.7, delay: 0.2 }}
            className="max-w-sm lg:ml-auto lg:pb-1"
          >
            <p className="text-sm leading-6 text-black/60 sm:text-base sm:leading-7">
              From the field to the streets, see Virat in motion.
              Real moments. Real energy. Made for the game.
            </p>

            <div
              className="
                mt-5 flex items-center gap-3
                text-[10px] font-bold uppercase
                tracking-[0.25em] text-black/70
              "
            >
              <span className="h-px w-8 bg-current" />
              {String(actionVideos.length).padStart(2, "0")} Featured videos
            </div>
          </motion.div>
        </div>

        {/* Responsive Video Grid */}
        <div
          className={`mt-10 grid grid-cols-1 gap-5 sm:mt-14 sm:grid-cols-2 ${
            actionVideos.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"
          }`}
        >
          {actionVideos.map((video, index) => (
            <ActionVideoCard key={video.id} video={video} index={index} />
          ))}
        </div>

        {/* Instagram CTA */}
        <motion.a
          href="https://www.instagram.com/"
          target="_blank"
          rel="noopener noreferrer"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{ duration: 0.7, delay: 0.2 }}
          className="
            group mt-10 flex items-center justify-between
            border-t border-black/10 pt-5
          "
        >
          <div className="flex items-center gap-3">
            <FaInstagram size={16} />

            <span
              className="
                text-[10px] font-bold uppercase
                tracking-[0.25em] text-black/70
                transition-colors duration-300
                group-hover:text-[#FF0000]
              "
            >
              Follow Virat on Instagram
            </span>
          </div>

          <ArrowUpRight
            size={18}
            strokeWidth={1.5}
            className="
              text-black/70 transition-all duration-300
              group-hover:-translate-y-1 group-hover:translate-x-1
              group-hover:text-[#FF0000]
            "
          />
        </motion.a>
      </div>
    </section>
  );
};

export default SeeItInAction;

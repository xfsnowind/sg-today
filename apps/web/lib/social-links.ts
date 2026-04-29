export const SOCIAL_LINKS = [
  {
    label: "Instagram",
    href: "https://www.instagram.com/sgtoday.sg",
  },
  {
    label: "小红书",
    href: "https://www.xiaohongshu.com/user/profile/6990235d000000002101375b",
  },
] as const;

export type SocialLink = (typeof SOCIAL_LINKS)[number];

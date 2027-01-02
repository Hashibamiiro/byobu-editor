export interface CharxAssetEntry {
  type: string;
  uri: string;
  name: string;
  ext: string;
}

export interface CharxLoreEntry {
  keys: string[];
  content: string;
  enabled?: boolean;
  insertion_order?: number;
}

export interface CharxCardJson {
  spec: 'chara_card_v3' | string;
  spec_version?: string;
  data: {
    name: string;
    description?: string;
    personality?: string;
    scenario?: string;
    first_mes?: string;
    alternate_greetings?: string[];
    system_prompt?: string;
    post_history_instructions?: string;
    character_book?: {
      entries?: CharxLoreEntry[];
    };
    assets?: CharxAssetEntry[];
    extensions?: {
      byobu?: {
        book?:import('../core/placement').Book; direction?:import('../core/placement').Direction; background?:string; initialCast?: string[];
        cast: Record<string, {name: string; voice: string; slot: import('./cast').ActorSlot; sprites?:Record<string,string>; outfits?: Record<string,string>; outfit?: Record<string,string>; costume?: Record<string,string>; faces?: string[]; motion?: import('../core/liveSprite').Motion; expressions?: Record<string,string>; guestProfile?: string; shareGuestProfile?: boolean; imagePrompt?: string; imageNegativePrompt?: string}>;
        sounds?:import('../core/sound').SoundTrack[];
        addedSounds?:string[];
        addedImages?:string[];
        lines: Array<{lineId?:string; takeDraft?:import('../core/takeDraft').TakeDraft; audioParts?:string[]; detachedAudioParts?:string[]; voiceReview?:{originalText:string; status:'pending'|'keep'|'detach'; reviewedText?:string}; speaker: string; text: string; /** Manual information-only line: shown with visual cues but never voiced. */ infoOnly?:boolean; /** Optional explicit reading text used for speech instead of `text`. */ reading?:string; image?: string; expression?:string; outfit?:string; costume?:string; looks?:Record<string,{expression?:string;outfit?:string}>; lineLooks?:Record<string,{expression?:string;outfit?:string}>; enter?:string[]; exit?:string[]; replace?:Record<string,string>; enterAnim?:import('../core/castAnim').CastAnimSpec; exitAnim?:import('../core/castAnim').CastAnimSpec; replaceAnim?:import('../core/castAnim').ReplaceAnimSpec; afterCast?:{enter?:string[];exit?:string[];replace?:Record<string,string>;enterAnim?:import('../core/castAnim').CastAnimSpec;exitAnim?:import('../core/castAnim').CastAnimSpec;replaceAnim?:import('../core/castAnim').ReplaceAnimSpec}; reaction?:Record<string,string>; art?:import('../core/curtain').Art; /** Stage backdrop instructions at the start / end of this line. */ backdrop?:import('../core/backdrop').LineBackdrop}>;
      };
      byobuWorld?: unknown;
      /** Episodes of the work: core/episodes.ts */
      byobuEpisodes?: unknown;
      byobuEngine?: unknown;
      risuai?: {
        defaultVariables?: string;
        additionalAssets?: Array<[string, string, string]>;
        customScripts?: unknown[];
        triggerscript?: unknown[];
      };
    };
  };
}

export interface RisuChatMessage {
  role: 'user' | 'char';
  data: string;
  time?: number;
}

export interface RisuChatExport {
  type?: string;
  ver?: number;
  data?: RisuChatExport;
  name?: string;
  fmIndex?: number;
  message?: RisuChatMessage[];
  scriptstate?: Record<string, string | number | boolean | null>;
}
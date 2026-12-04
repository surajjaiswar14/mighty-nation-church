import type { ChurchConfig } from '../config/churchConfig';
import { initialChurchConfig } from '../config/churchConfig';
import { isSupabaseConfigured, supabase } from './supabaseClient';

export interface PrayerRequest {
  id: string;
  fullName: string;
  phoneNumber?: string;
  email?: string;
  prayerRequest: string;
  permissionToContact: boolean;
  status: 'pending' | 'prayed' | 'archived';
  createdAt: string;
  adminNotes?: string;
}

export interface ContactMessage {
  id: string;
  name: string;
  email: string;
  phone?: string;
  subject: string;
  message: string;
  status: 'unread' | 'read' | 'replied';
  createdAt: string;
}

const CONFIG_STORAGE_KEY = 'mnc_church_config_v1';
const PRAYERS_STORAGE_KEY = 'mnc_prayer_requests_v1';
const MESSAGES_STORAGE_KEY = 'mnc_contact_messages_v1';
const ADMIN_AUTH_KEY = 'mnc_admin_auth_v1';
const ADMIN_PASSCODE_KEY = 'mnc_admin_passcode_v1';
const ADMIN_PASSCODE = 'NISHA@144';
const STORAGE_BUCKET = 'church-media';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Seed sample prayer requests for local demonstration when Supabase is not connected
const initialPrayerRequests: PrayerRequest[] = [
  {
    id: 'pr-demo-1',
    fullName: 'Rahul Sharma',
    phoneNumber: '+91 98765 43210',
    email: 'rahul.s@example.com',
    prayerRequest: 'Please pray for my mother\'s health and full recovery in the hospital.',
    permissionToContact: true,
    status: 'pending',
    createdAt: new Date(Date.now() - 86400000).toISOString(),
    adminNotes: 'Intercession team notified'
  },
  {
    id: 'pr-demo-2',
    fullName: 'Grace Fernandes',
    phoneNumber: '+91 98200 12345',
    email: 'grace.f@example.com',
    prayerRequest: 'Praying for guidance and favor in our family\'s job search and children\'s education.',
    permissionToContact: true,
    status: 'prayed',
    createdAt: new Date(Date.now() - 172800000).toISOString(),
    adminNotes: 'Prayed during Friday Fasting session'
  }
];

interface DbPrayerRow {
  id: string;
  full_name: string;
  phone_number: string | null;
  email: string | null;
  prayer_request: string;
  permission_to_contact: boolean | null;
  status: PrayerRequest['status'];
  admin_notes: string | null;
  created_at: string;
}

interface DbContactRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  subject: string | null;
  message: string;
  status: ContactMessage['status'];
  created_at: string;
}

export class ChurchStateService {
  private static listeners: Array<() => void> = [];

  public static subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private static notify() {
    this.listeners.forEach(l => {
      try {
        l();
      } catch (e) {
        console.error('Error notifying listener:', e);
      }
    });
  }

  private static generateUuid(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  private static readLocalStorageArray<T>(key: string): T[] {
    try {
      const stored = localStorage.getItem(key);
      if (stored) {
        const parsed = JSON.parse(stored);
        return Array.isArray(parsed) ? (parsed as T[]) : [];
      }
    } catch (e) {
      console.warn(`Failed reading ${key} from storage`, e);
    }
    return [];
  }

  private static getAdminPasscode(): string {
    return sessionStorage.getItem(ADMIN_PASSCODE_KEY) || ADMIN_PASSCODE;
  }

  private static mapDbPrayer(row: DbPrayerRow): PrayerRequest {
    return {
      id: row.id,
      fullName: row.full_name,
      phoneNumber: row.phone_number || undefined,
      email: row.email || undefined,
      prayerRequest: row.prayer_request,
      permissionToContact: row.permission_to_contact ?? true,
      status: row.status,
      adminNotes: row.admin_notes || undefined,
      createdAt: row.created_at
    };
  }

  private static mapDbContact(row: DbContactRow): ContactMessage {
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone || undefined,
      subject: row.subject || 'General Inquiry',
      message: row.message,
      status: row.status,
      createdAt: row.created_at
    };
  }

  /**
   * Convert Google Drive share/view URLs into direct embeddable image URLs.
   */
  public static normalizeImageUrl(url: string): string {
    const trimmed = url.trim();
    if (!trimmed) return trimmed;

    const fileMatch = trimmed.match(/https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (fileMatch) {
      return `https://lh3.googleusercontent.com/d/${fileMatch[1]}`;
    }

    const queryMatch = trimmed.match(/https?:\/\/drive\.google\.com\/(?:open|uc|thumbnail)\?[^#]*\bid=([a-zA-Z0-9_-]+)/);
    if (queryMatch) {
      return `https://lh3.googleusercontent.com/d/${queryMatch[1]}`;
    }

    return trimmed;
  }

  private static readonly legacyPlaceholderImages: Record<string, string> = {
    'john-gladstone': 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=600&q=80',
    'priscilla-gladstone': 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=600&q=80',
    'pastor-mukesh': 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=600&q=80',
    'sister-sangeeta': 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&w=600&q=80',
    'worship-team': 'https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?auto=format&fit=crop&w=1200&q=80',
    'gal-1': 'https://images.unsplash.com/photo-1438232992991-995b7058bbb3?auto=format&fit=crop&w=900&q=80',
    'gal-2': 'https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?auto=format&fit=crop&w=900&q=80',
    'gal-3': 'https://images.unsplash.com/photo-1545239351-ef35f43d514b?auto=format&fit=crop&w=900&q=80',
    'gal-4': 'https://images.unsplash.com/photo-1548625361-195972834b64?auto=format&fit=crop&w=900&q=80',
    'gal-5': 'https://images.unsplash.com/photo-1511632765486-a01980e01a18?auto=format&fit=crop&w=900&q=80',
    'gal-6': 'https://images.unsplash.com/photo-1519741497674-611481863552?auto=format&fit=crop&w=900&q=80',
    'gal-7': 'https://images.unsplash.com/photo-1507692049790-de58290a4334?auto=format&fit=crop&w=900&q=80',
    'gal-8': 'https://images.unsplash.com/photo-1529070538774-1843cb3265df?auto=format&fit=crop&w=900&q=80'
  };

  private static normalizeConfigImages(config: ChurchConfig): ChurchConfig {
    const defaultLeaders = new Map(initialChurchConfig.leadership.map(l => [l.id, l.image]));
    const defaultGallery = new Map(initialChurchConfig.galleryItems.map(g => [g.id, g.imageUrl]));

    return {
      ...config,
      historyTimeline: config.historyTimeline.map(item => ({
        ...item,
        image: this.normalizeImageUrl(item.image)
      })),
      leadership: config.leadership.map(leader => {
        const normalized = this.normalizeImageUrl(leader.image);
        const isLegacyPlaceholder = normalized === this.legacyPlaceholderImages[leader.id];
        return {
          ...leader,
          image: isLegacyPlaceholder ? (defaultLeaders.get(leader.id) || normalized) : normalized
        };
      }),
      worshipTeam: {
        ...config.worshipTeam,
        image: (() => {
          const normalized = this.normalizeImageUrl(config.worshipTeam.image);
          return normalized === this.legacyPlaceholderImages['worship-team']
            ? initialChurchConfig.worshipTeam.image
            : normalized;
        })()
      },
      galleryItems: config.galleryItems.map(item => {
        const normalized = this.normalizeImageUrl(item.imageUrl);
        const isLegacyPlaceholder = normalized === this.legacyPlaceholderImages[item.id];
        return {
          ...item,
          imageUrl: isLegacyPlaceholder ? (defaultGallery.get(item.id) || normalized) : normalized
        };
      }),
      events: config.events.map(event => ({
        ...event,
        image: this.normalizeImageUrl(event.image)
      }))
    };
  }

  private static applyCloudConfig(rawConfig: Partial<ChurchConfig>) {
    const merged = this.normalizeConfigImages({
      ...initialChurchConfig,
      ...rawConfig
    });
    try {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(merged));
    } catch (e) {
      console.warn('Failed caching cloud config locally', e);
    }
    this.notify();
  }

  // CLOUD CONFIG SYNC + REALTIME SUBSCRIPTION
  public static async syncConfigFromCloud(): Promise<ChurchConfig> {
    if (!isSupabaseConfigured || !supabase) {
      return this.getConfig();
    }

    try {
      const { data, error } = await supabase
        .from('church_config')
        .select('config')
        .eq('id', 'default')
        .maybeSingle();

      if (error) {
        console.warn('Supabase config fetch notice:', error.message);
        return this.getConfig();
      }

      if (data?.config && typeof data.config === 'object') {
        this.applyCloudConfig(data.config as Partial<ChurchConfig>);
      }
    } catch (e) {
      console.warn('Failed syncing church config from cloud', e);
    }

    return this.getConfig();
  }

  public static initCloudSync(): () => void {
    void this.syncConfigFromCloud();

    if (!isSupabaseConfigured || !supabase) {
      return () => { };
    }

    const client = supabase;
    const channel = client
      .channel('church_config_live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'church_config', filter: 'id=eq.default' },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            try {
              localStorage.removeItem(CONFIG_STORAGE_KEY);
            } catch {
              // Ignore storage errors
            }
            this.notify();
            return;
          }

          const record = payload.new as { config?: Partial<ChurchConfig> } | null;
          if (record?.config && typeof record.config === 'object') {
            this.applyCloudConfig(record.config);
          }
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }

  // DIRECT IMAGE UPLOAD (SUPABASE STORAGE)
  public static async uploadImage(file: File, folder = 'uploads'): Promise<{ url?: string; error?: string }> {
    if (!isSupabaseConfigured || !supabase) {
      return { error: 'Connect Supabase first to upload photos directly from your device.' };
    }

    if (!file.type.startsWith('image/')) {
      return { error: 'Please select an image file (JPG, PNG, WebP, or GIF).' };
    }

    if (file.size > 5 * 1024 * 1024) {
      return { error: 'Image size must be 5 MB or smaller.' };
    }

    try {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
      const safeFolder = folder.replace(/[^a-z0-9_-]/gi, '') || 'uploads';
      const filePath = `${safeFolder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(filePath, file, {
          cacheControl: '3600',
          upsert: false
        });

      if (uploadError) {
        return { error: uploadError.message };
      }

      const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(filePath);
      return { url: data.publicUrl };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Failed uploading image.' };
    }
  }

  // CONFIGURATION
  public static getConfig(): ChurchConfig {
    try {
      const stored = localStorage.getItem(CONFIG_STORAGE_KEY);
      if (stored) {
        return this.normalizeConfigImages({ ...initialChurchConfig, ...JSON.parse(stored) });
      }
    } catch (e) {
      console.warn('Failed reading church config from storage, falling back to initial config', e);
    }
    return initialChurchConfig;
  }

  public static async saveConfig(config: ChurchConfig): Promise<{ synced: boolean; error?: string }> {
    const normalized = this.normalizeConfigImages(config);
    try {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(normalized));
      this.notify();
    } catch (e) {
      console.error('Failed saving church config to storage', e);
    }

    if (!isSupabaseConfigured || !supabase) {
      return { synced: false };
    }

    try {
      const { error } = await supabase.rpc('save_church_config', {
        admin_passcode: this.getAdminPasscode(),
        new_config: normalized
      });

      if (error) {
        console.error('Failed saving church config to Supabase:', error);
        return { synced: false, error: error.message };
      }

      return { synced: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Cloud sync failed';
      console.error('Failed saving church config to Supabase:', e);
      return { synced: false, error: msg };
    }
  }

  public static async resetConfigToDefault(): Promise<{ config: ChurchConfig; synced: boolean; error?: string }> {
    try {
      localStorage.removeItem(CONFIG_STORAGE_KEY);
      this.notify();
    } catch (e) {
      console.error('Failed resetting church config', e);
    }

    if (!isSupabaseConfigured || !supabase) {
      return { config: initialChurchConfig, synced: false };
    }

    try {
      const { error } = await supabase.rpc('reset_church_config', {
        admin_passcode: this.getAdminPasscode()
      });

      if (error) {
        return { config: initialChurchConfig, synced: false, error: error.message };
      }

      return { config: initialChurchConfig, synced: true };
    } catch (e) {
      return {
        config: initialChurchConfig,
        synced: false,
        error: e instanceof Error ? e.message : 'Cloud reset failed'
      };
    }
  }

  // PRAYER REQUESTS
  public static getPrayerRequests(): PrayerRequest[] {
    try {
      const stored = localStorage.getItem(PRAYERS_STORAGE_KEY);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (e) {
      console.warn('Failed reading prayer requests from storage', e);
    }
    return isSupabaseConfigured ? [] : initialPrayerRequests;
  }

  public static async fetchPrayerRequestsFromCloud(): Promise<{ items: PrayerRequest[]; error?: string }> {
    if (!isSupabaseConfigured || !supabase) {
      return { items: this.getPrayerRequests() };
    }

    try {
      const localItems = this.readLocalStorageArray<PrayerRequest>(PRAYERS_STORAGE_KEY);
      const unsyncedRealLocal = localItems.filter(
        item => !item.id.startsWith('pr-demo-') && !UUID_REGEX.test(item.id)
      );

      const { data, error } = await supabase.rpc('admin_get_prayer_requests', {
        admin_passcode: this.getAdminPasscode()
      });

      if (error) {
        console.warn('Failed fetching prayer requests from Supabase:', error.message);
        return { items: this.getPrayerRequests(), error: error.message };
      }

      let rows = ((data || []) as DbPrayerRow[]).map(row => this.mapDbPrayer(row));

      // Preserve & migrate any existing non-demo local submissions into Supabase
      if (unsyncedRealLocal.length > 0) {
        const remainingUnsynced: PrayerRequest[] = [];
        let migratedAny = false;

        for (const item of unsyncedRealLocal) {
          const newId = this.generateUuid();
          const { error: insertError } = await supabase.from('prayer_requests').insert([
            {
              id: newId,
              full_name: item.fullName,
              phone_number: item.phoneNumber || null,
              email: item.email || null,
              prayer_request: item.prayerRequest,
              permission_to_contact: item.permissionToContact,
              status: item.status,
              admin_notes: item.adminNotes || null,
              created_at: item.createdAt
            }
          ]);

          if (insertError) {
            console.warn('Failed migrating local prayer request:', insertError.message);
            remainingUnsynced.push(item);
          } else {
            migratedAny = true;
          }
        }

        if (migratedAny) {
          const { data: refreshed, error: refreshError } = await supabase.rpc('admin_get_prayer_requests', {
            admin_passcode: this.getAdminPasscode()
          });
          if (!refreshError && refreshed) {
            rows = (refreshed as DbPrayerRow[]).map(row => this.mapDbPrayer(row));
          }
        }

        const combined = [...remainingUnsynced, ...rows];
        localStorage.setItem(PRAYERS_STORAGE_KEY, JSON.stringify(combined));
        return { items: combined };
      }

      localStorage.setItem(PRAYERS_STORAGE_KEY, JSON.stringify(rows));
      return { items: rows };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed loading prayer requests';
      console.warn('Failed fetching prayer requests from Supabase:', e);
      return { items: this.getPrayerRequests(), error: msg };
    }
  }

  public static async submitPrayerRequest(
    data: Omit<PrayerRequest, 'id' | 'status' | 'createdAt'>
  ): Promise<{ success: boolean; message: string; id: string }> {
    try {
      const newRequest: PrayerRequest = {
        ...data,
        id: this.generateUuid(),
        status: 'pending',
        createdAt: new Date().toISOString()
      };

      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase.from('prayer_requests').insert([
          {
            id: newRequest.id,
            full_name: data.fullName,
            phone_number: data.phoneNumber || null,
            email: data.email || null,
            prayer_request: data.prayerRequest,
            permission_to_contact: data.permissionToContact,
            status: 'pending',
            created_at: newRequest.createdAt
          }
        ]);
        if (error) {
          console.error('Supabase prayer insert failed:', error.message);
          return {
            success: false,
            message: 'Unable to save your prayer request to the server right now. Please try again shortly.',
            id: ''
          };
        }
      }

      const current = this.getPrayerRequests();
      const updated = [newRequest, ...current];
      localStorage.setItem(PRAYERS_STORAGE_KEY, JSON.stringify(updated));
      this.notify();

      return {
        success: true,
        message: 'Thank you for sharing your prayer request. Our ministry team will connect with you.',
        id: newRequest.id
      };
    } catch (e) {
      console.error('Failed submitting prayer request', e);
      return {
        success: false,
        message: 'Unable to save request. Please try again or reach out to us directly.',
        id: ''
      };
    }
  }

  public static async updatePrayerStatus(
    id: string,
    status: PrayerRequest['status'],
    notes?: string
  ): Promise<{ error?: string }> {
    try {
      if (isSupabaseConfigured && supabase && UUID_REGEX.test(id)) {
        const { error } = await supabase.rpc('admin_update_prayer_status', {
          admin_passcode: this.getAdminPasscode(),
          request_id: id,
          new_status: status,
          new_notes: notes ?? null
        });
        if (error) {
          console.warn('Failed updating prayer status in Supabase:', error.message);
          return { error: error.message };
        }
      }

      const current = this.getPrayerRequests();
      const updated = current.map(item => {
        if (item.id === id) {
          return {
            ...item,
            status,
            adminNotes: notes !== undefined ? notes : item.adminNotes
          };
        }
        return item;
      });
      localStorage.setItem(PRAYERS_STORAGE_KEY, JSON.stringify(updated));
      this.notify();
      return {};
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed updating prayer status';
      console.error('Failed updating prayer status', e);
      return { error: msg };
    }
  }

  public static async deletePrayerRequest(id: string): Promise<{ error?: string }> {
    try {
      if (isSupabaseConfigured && supabase && UUID_REGEX.test(id)) {
        const { error } = await supabase.rpc('admin_delete_prayer_request', {
          admin_passcode: this.getAdminPasscode(),
          request_id: id
        });
        if (error) {
          console.warn('Failed deleting prayer request in Supabase:', error.message);
          return { error: error.message };
        }
      }

      const current = this.getPrayerRequests();
      const updated = current.filter(item => item.id !== id);
      localStorage.setItem(PRAYERS_STORAGE_KEY, JSON.stringify(updated));
      this.notify();
      return {};
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed deleting prayer request';
      console.error('Failed deleting prayer request', e);
      return { error: msg };
    }
  }

  // CONTACT MESSAGES
  public static getContactMessages(): ContactMessage[] {
    try {
      const stored = localStorage.getItem(MESSAGES_STORAGE_KEY);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (e) {
      console.warn('Failed reading contact messages from storage', e);
    }
    return [];
  }

  public static async fetchContactMessagesFromCloud(): Promise<{ items: ContactMessage[]; error?: string }> {
    if (!isSupabaseConfigured || !supabase) {
      return { items: this.getContactMessages() };
    }

    try {
      const localItems = this.readLocalStorageArray<ContactMessage>(MESSAGES_STORAGE_KEY);
      const unsyncedLocal = localItems.filter(item => !UUID_REGEX.test(item.id));

      const { data, error } = await supabase.rpc('admin_get_contact_messages', {
        admin_passcode: this.getAdminPasscode()
      });

      if (error) {
        console.warn('Failed fetching contact messages from Supabase:', error.message);
        return { items: this.getContactMessages(), error: error.message };
      }

      let rows = ((data || []) as DbContactRow[]).map(row => this.mapDbContact(row));

      if (unsyncedLocal.length > 0) {
        const remainingUnsynced: ContactMessage[] = [];
        let migratedAny = false;

        for (const item of unsyncedLocal) {
          const newId = this.generateUuid();
          const { error: insertError } = await supabase.from('contact_messages').insert([
            {
              id: newId,
              name: item.name,
              email: item.email,
              phone: item.phone || null,
              subject: item.subject,
              message: item.message,
              status: item.status,
              created_at: item.createdAt
            }
          ]);

          if (insertError) {
            console.warn('Failed migrating local contact message:', insertError.message);
            remainingUnsynced.push(item);
          } else {
            migratedAny = true;
          }
        }

        if (migratedAny) {
          const { data: refreshed, error: refreshError } = await supabase.rpc('admin_get_contact_messages', {
            admin_passcode: this.getAdminPasscode()
          });
          if (!refreshError && refreshed) {
            rows = (refreshed as DbContactRow[]).map(row => this.mapDbContact(row));
          }
        }

        const combined = [...remainingUnsynced, ...rows];
        localStorage.setItem(MESSAGES_STORAGE_KEY, JSON.stringify(combined));
        return { items: combined };
      }

      localStorage.setItem(MESSAGES_STORAGE_KEY, JSON.stringify(rows));
      return { items: rows };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed loading contact messages';
      console.warn('Failed fetching contact messages from Supabase:', e);
      return { items: this.getContactMessages(), error: msg };
    }
  }

  public static async submitContactMessage(
    data: Omit<ContactMessage, 'id' | 'status' | 'createdAt'>
  ): Promise<{ success: boolean; message: string }> {
    try {
      const newMessage: ContactMessage = {
        ...data,
        id: this.generateUuid(),
        status: 'unread',
        createdAt: new Date().toISOString()
      };

      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase.from('contact_messages').insert([
          {
            id: newMessage.id,
            name: data.name,
            email: data.email,
            phone: data.phone || null,
            subject: data.subject,
            message: data.message,
            status: 'unread',
            created_at: newMessage.createdAt
          }
        ]);
        if (error) {
          console.error('Supabase contact insert failed:', error.message);
          return {
            success: false,
            message: 'Unable to send your message to the server right now. Please try again shortly.'
          };
        }
      }

      const current = this.getContactMessages();
      localStorage.setItem(MESSAGES_STORAGE_KEY, JSON.stringify([newMessage, ...current]));
      this.notify();

      return {
        success: true,
        message: 'Thank you for contacting Mighty Nation Church. We will be in touch with you shortly.'
      };
    } catch (e) {
      console.error('Failed saving contact message', e);
      return {
        success: false,
        message: 'An error occurred while submitting your message.'
      };
    }
  }

  public static async updateContactStatus(
    id: string,
    status: ContactMessage['status']
  ): Promise<{ error?: string }> {
    try {
      if (isSupabaseConfigured && supabase && UUID_REGEX.test(id)) {
        const { error } = await supabase.rpc('admin_update_contact_status', {
          admin_passcode: this.getAdminPasscode(),
          message_id: id,
          new_status: status
        });
        if (error) {
          console.warn('Failed updating contact message status in Supabase:', error.message);
          return { error: error.message };
        }
      }

      const current = this.getContactMessages();
      const updated = current.map(msg => msg.id === id ? { ...msg, status } : msg);
      localStorage.setItem(MESSAGES_STORAGE_KEY, JSON.stringify(updated));
      this.notify();
      return {};
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed updating contact message status';
      console.error('Failed updating contact message status', e);
      return { error: msg };
    }
  }

  public static async deleteContactMessage(id: string): Promise<{ error?: string }> {
    try {
      if (isSupabaseConfigured && supabase && UUID_REGEX.test(id)) {
        const { error } = await supabase.rpc('admin_delete_contact_message', {
          admin_passcode: this.getAdminPasscode(),
          message_id: id
        });
        if (error) {
          console.warn('Failed deleting contact message in Supabase:', error.message);
          return { error: error.message };
        }
      }

      const current = this.getContactMessages();
      const updated = current.filter(msg => msg.id !== id);
      localStorage.setItem(MESSAGES_STORAGE_KEY, JSON.stringify(updated));
      this.notify();
      return {};
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed deleting contact message';
      console.error('Failed deleting contact message', e);
      return { error: msg };
    }
  }

  // AUTHENTICATION FOR ADMIN
  public static isAdminAuthenticated(): boolean {
    try {
      localStorage.removeItem('mnc_custom_admin_pin');
    } catch {
      // Ignore storage errors
    }
    return sessionStorage.getItem(ADMIN_AUTH_KEY) === 'authenticated';
  }

  public static adminLogin(passcode: string): boolean {
    try {
      localStorage.removeItem('mnc_custom_admin_pin');
    } catch {
      // Ignore storage errors
    }
    const trimmed = passcode.trim();
    if (trimmed === ADMIN_PASSCODE) {
      sessionStorage.setItem(ADMIN_AUTH_KEY, 'authenticated');
      sessionStorage.setItem(ADMIN_PASSCODE_KEY, trimmed);
      return true;
    }
    return false;
  }

  public static adminLogout(): void {
    sessionStorage.removeItem(ADMIN_AUTH_KEY);
    sessionStorage.removeItem(ADMIN_PASSCODE_KEY);
  }
}

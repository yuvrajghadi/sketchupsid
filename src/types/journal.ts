export type JournalStatus = 'draft' | 'published';

export interface JournalEntry {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  coverImageUrl?: string;
  status: JournalStatus;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  tags?: string[];
}

export interface JournalCreateInput {
  id?: string;
  title: string;
  slug?: string;
  excerpt: string;
  content: string;
  coverImageUrl?: string;
  status: JournalStatus;
  publishedAt?: string;
  tags?: string[];
}

export type JournalUpdateInput = Partial<Omit<JournalEntry, 'id' | 'createdAt'>>;

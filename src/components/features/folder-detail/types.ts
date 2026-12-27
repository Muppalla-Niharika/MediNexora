export interface SubfolderItem {
  id: string;
  name: string;
  hospital_name: string | null;
  visit_date: string | null;
  notes: string | null;
  fileCount: number;
}

export interface FileItem {
  id: string;
  display_name: string;
  mime_type: string;
  size_bytes: number;
  notes: string | null;
  uploaded_at: string | null;
  created_at: string;
}

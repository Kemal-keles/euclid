/**
 * Katman, blok ve stil adları için büyük/küçük harfe duyarsız anahtar.
 * JavaScript'te 'ı' da 'i' de 'I' olur; "Kapı" ile "Kapi" karışmasın diye 'ı' ayrı tutulur.
 */
export const key = (s) => String(s ?? '').replace(/ı/g, '\ue000').toUpperCase();

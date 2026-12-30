// Builds the Excel workbook. Only the Admin app has a button for it.
window.exportExcel = async function ({ printers, reports }) {
  if (!window.XLSX) await loadScript('vendor/xlsx.mini.min.js');
  const D = ms => ms ? { t: 'n', v: (ms - new Date(ms).getTimezoneOffset() * 60000) / 86400000 + 25569, z: 'm/d/yyyy h:mm AM/PM' } : '';
  const sheet = (head, rows, widths) => {
    const ws = XLSX.utils.aoa_to_sheet([head, ...rows]);
    ws['!cols'] = widths.map(wch => ({ wch }));
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: head.length - 1 } }) };
    return ws;
  };
  const list = printers.filter(p => !p.removed).sort((a, b) => a.serial.localeCompare(b.serial));
  const cap = s => s[0].toUpperCase() + s.slice(1);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(
    ['Serial Number', 'Status', 'Checked Out To', 'Checked Out On', 'Added By', 'Added On', 'Last Updated By', 'Last Updated On'],
    list.map(p => [p.serial, cap(p.status), p.outTo || '', D(p.outAt), p.addedBy, D(p.addedAt), p.updatedBy, D(p.updatedAt)]),
    [24, 10, 20, 20, 18, 20, 18, 20]), 'Master List');
  XLSX.utils.book_append_sheet(wb, sheet(['Serial Number', 'Checked Out To', 'Checked Out On', 'Status'],
    list.filter(p => p.outTo).map(p => [p.serial, p.outTo, D(p.outAt), cap(p.status)]), [24, 20, 20, 10]), 'Checked Out');
  XLSX.utils.book_append_sheet(wb, sheet(['Count Date', 'Counted By', 'Found', 'Missing', 'Missing Serial Numbers'],
    reports.map(r => [D(r.at), r.by, r.found.length, r.missing.length, r.missing.join(', ').slice(0, 32000)]), [20, 18, 8, 9, 60]), 'Counts');
  const now = new Date(), pad = n => String(n).padStart(2, '0');
  const name = `printer-master-list-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.xlsx`;
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const file = new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], name, { type });
  // iPhone home-screen apps can't download directly, so use the share menu there.
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') throw e; });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};

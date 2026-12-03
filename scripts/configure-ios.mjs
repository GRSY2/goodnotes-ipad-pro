import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const plistPath = path.resolve(__dirname, '..', 'ios', 'App', 'App', 'Info.plist');

if (!fs.existsSync(plistPath)) {
  console.log('Info.plist not found yet, skipping plist customization.');
  process.exit(0);
}

let plist = fs.readFileSync(plistPath, 'utf8');

// Enable iPad Split View & Slide Over multitasking cleanly without duplicate key
if (plist.includes('<key>UIRequiresFullScreen</key>')) {
  plist = plist.replace(/<key>UIRequiresFullScreen<\/key>\s*<true\/>/g, '<key>UIRequiresFullScreen</key>\n\t<false/>');
} else {
  const idx = plist.lastIndexOf('</dict>');
  if (idx !== -1) {
    plist = plist.slice(0, idx) + '\t<key>UIRequiresFullScreen</key>\n\t<false/>\n' + plist.slice(idx);
  }
}

const permissions = [
  ['NSFaceIDUsageDescription', 'Kilitli defter ve klasörlerinizi Face ID ile hızlıca açabilmek için izin gereklidir.'],
  ['NSMicrophoneUsageDescription', 'Not alırken eşzamanlı ders ve ses kaydı yapabilmek için mikrofon izni gereklidir.'],
  ['NSSpeechRecognitionUsageDescription', 'Ses kayıtlarınızı metne dönüştürebilmek için konuşma tanıma izni gereklidir.'],
  ['NSCameraUsageDescription', 'Defterlerinize fotoğraf çekerek ve belge tarayarak sayfa ekleyebilmek için kamera izni gereklidir.'],
  ['NSPhotoLibraryUsageDescription', 'Notlarınıza fotoğraf ve görsel ekleyebilmek için fotoğraf arşivi izni gereklidir.'],
  ['NSPhotoLibraryAddUsageDescription', 'Dışa aktardığınız sayfaları fotoğraflara kaydedebilmek için izin gereklidir.']
];

let additions = '';
for (const [key, desc] of permissions) {
  if (!plist.includes(`<key>${key}</key>`)) {
    additions += `\t<key>${key}</key>\n\t<string>${desc}</string>\n`;
  }
}

if (!plist.includes('<key>UIFileSharingEnabled</key>')) {
  additions += '\t<key>UIFileSharingEnabled</key>\n\t<true/>\n';
}
if (!plist.includes('<key>LSSupportsOpeningDocumentsInPlace</key>')) {
  additions += '\t<key>LSSupportsOpeningDocumentsInPlace</key>\n\t<true/>\n';
}

if (!plist.includes('<key>CFBundleDocumentTypes</key>')) {
  additions += `\t<key>CFBundleDocumentTypes</key>
\t<array>
\t\t<dict>
\t\t\t<key>CFBundleTypeName</key>
\t\t\t<string>Goodnotes Notebook</string>
\t\t\t<key>LSHandlerRank</key>
\t\t\t<string>Alternate</string>
\t\t\t<key>LSItemContentTypes</key>
\t\t\t<array>
\t\t\t\t<string>com.goodnotes.gnpackage</string>
\t\t\t\t<string>public.zip-archive</string>
\t\t\t\t<string>public.data</string>
\t\t\t</array>
\t\t</dict>
\t\t<dict>
\t\t\t<key>CFBundleTypeName</key>
\t\t\t<string>PDF Document</string>
\t\t\t<key>LSHandlerRank</key>
\t\t\t<string>Alternate</string>
\t\t\t<key>LSItemContentTypes</key>
\t\t\t<array>
\t\t\t\t<string>com.adobe.pdf</string>
\t\t\t</array>
\t\t</dict>
\t</array>
`;
}

if (!plist.includes('<key>UTImportedTypeDeclarations</key>')) {
  additions += `\t<key>UTImportedTypeDeclarations</key>
\t<array>
\t\t<dict>
\t\t\t<key>UTTypeIdentifier</key>
\t\t\t<string>com.goodnotes.gnpackage</string>
\t\t\t<key>UTTypeDescription</key>
\t\t\t<string>Goodnotes Notebook Package</string>
\t\t\t<key>UTTypeConformsTo</key>
\t\t\t<array>
\t\t\t\t<string>public.zip-archive</string>
\t\t\t\t<string>public.data</string>
\t\t\t</array>
\t\t\t<key>UTTypeTagSpecification</key>
\t\t\t<dict>
\t\t\t\t<key>public.filename-extension</key>
\t\t\t\t<array>
\t\t\t\t\t<string>goodnotes</string>
\t\t\t\t\t<string>grsynotes</string>
\t\t\t\t</array>
\t\t\t</dict>
\t\t</dict>
\t</array>
`;
}

if (additions) {
  const lastDictIndex = plist.lastIndexOf('</dict>');
  if (lastDictIndex !== -1) {
    plist = plist.slice(0, lastDictIndex) + additions + plist.slice(lastDictIndex);
  }
}

fs.writeFileSync(plistPath, plist, 'utf8');
console.log('Successfully updated Info.plist for iPad permissions and Split View multitasking.');

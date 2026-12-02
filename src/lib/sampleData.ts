/**
 * Realistic seed data for SDN Tanjungrejo 2
 */
import { addDoc, collection, doc, setDoc, getDocs } from 'firebase/firestore';
import { db } from './firebase';

export async function seedInitialSchoolData(): Promise<{ success: boolean; message: string }> {
  try {
    // Check if classes already exist
    const classesSnap = await getDocs(collection(db, 'classes'));
    if (!classesSnap.empty) {
      return { success: true, message: 'Data awal sudah tersedia.' };
    }

    // 1. Classes
    const defaultClasses = [
      { name: 'Kelas 4-A', gradeLevel: 4, academicYear: '2024/2025', isActive: true, createdAt: new Date().toISOString() },
      { name: 'Kelas 5-A', gradeLevel: 5, academicYear: '2024/2025', isActive: true, createdAt: new Date().toISOString() },
      { name: 'Kelas 6-A', gradeLevel: 6, academicYear: '2024/2025', isActive: true, createdAt: new Date().toISOString() },
      { name: 'Kelas 6-B', gradeLevel: 6, academicYear: '2024/2025', isActive: true, createdAt: new Date().toISOString() }
    ];

    const classIdMap: Record<string, string> = {};
    for (const cls of defaultClasses) {
      const docRef = await addDoc(collection(db, 'classes'), cls);
      classIdMap[cls.name] = docRef.id;
    }

    // 2. Subjects
    const defaultSubjects = [
      { code: 'MTK', name: 'Matematika', isActive: true, createdAt: new Date().toISOString() },
      { code: 'BIND', name: 'Bahasa Indonesia', isActive: true, createdAt: new Date().toISOString() },
      { code: 'IPAS', name: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)', isActive: true, createdAt: new Date().toISOString() },
      { code: 'PPKN', name: 'Pendidikan Pancasila', isActive: true, createdAt: new Date().toISOString() },
      { code: 'PAI', name: 'Pendidikan Agama Islam', isActive: true, createdAt: new Date().toISOString() }
    ];

    const subjectIdMap: Record<string, string> = {};
    for (const sub of defaultSubjects) {
      const docRef = await addDoc(collection(db, 'subjects'), sub);
      subjectIdMap[sub.code] = docRef.id;
    }

    // 3. Students
    const defaultStudents = [
      { nis: '101010', name: 'Kun Aguesro', passwordHash: 'c06b5e80eeba0b9f369a4fafa4d5f8b61f0da26a32cc5ebbdd2be1e3397e6c23', classId: classIdMap['Kelas 6-A'], className: 'Kelas 6-A', gender: 'L', isActive: true, role: 'STUDENT', createdAt: new Date().toISOString() },
      { nis: '2024003', name: 'Budi Santoso', password: '123456', classId: classIdMap['Kelas 6-A'], className: 'Kelas 6-A', gender: 'L', isActive: true, createdAt: new Date().toISOString() },
      { nis: '2024004', name: 'Dewi Lestari', password: '123456', classId: classIdMap['Kelas 6-A'], className: 'Kelas 6-A', gender: 'P', isActive: true, createdAt: new Date().toISOString() },
      { nis: '2024005', name: 'Dimas Anggara', password: '123456', classId: classIdMap['Kelas 6-B'], className: 'Kelas 6-B', gender: 'L', isActive: true, createdAt: new Date().toISOString() },
      { nis: '2024006', name: 'Zahra Putri Ramadhani', password: '123456', classId: classIdMap['Kelas 6-B'], className: 'Kelas 6-B', gender: 'P', isActive: true, createdAt: new Date().toISOString() }
    ];

    for (const std of defaultStudents) {
      await addDoc(collection(db, 'students'), std);
    }

    // 4. Questions (Matematika & IPAS Kelas 6)
    const defaultQuestions = [
      {
        subjectId: subjectIdMap['MTK'],
        subjectName: 'Matematika',
        gradeLevel: 6,
        type: 'MULTIPLE_CHOICE',
        questionText: 'Hasil dari 1.250 + 750 : 25 - 150 adalah ...',
        options: [
          { key: 'A', text: '1.130' },
          { key: 'B', text: '1.200' },
          { key: 'C', text: '1.230' },
          { key: 'D', text: '1.300' }
        ],
        weight: 15,
        correctAnswer: 'A',
        explanation: 'Operasi pembagian didahulukan: 750 : 25 = 30. Lalu 1.250 + 30 - 150 = 1.130.',
        status: 'ACTIVE',
        createdAt: new Date().toISOString()
      },
      {
        subjectId: subjectIdMap['MTK'],
        subjectName: 'Matematika',
        gradeLevel: 6,
        type: 'MULTIPLE_CHOICE',
        questionText: 'Sebuah lingkaran memiliki jari-jari 14 cm. Keliling lingkaran tersebut adalah ... (π = 22/7)',
        options: [
          { key: 'A', text: '44 cm' },
          { key: 'B', text: '88 cm' },
          { key: 'C', text: '154 cm' },
          { key: 'D', text: '616 cm' }
        ],
        weight: 15,
        correctAnswer: 'B',
        explanation: 'Keliling = 2 x π x r = 2 x 22/7 x 14 = 88 cm.',
        status: 'ACTIVE',
        createdAt: new Date().toISOString()
      },
      {
        subjectId: subjectIdMap['MTK'],
        subjectName: 'Matematika',
        gradeLevel: 6,
        type: 'TRUE_FALSE',
        questionText: 'Bilangan prima terkecil adalah 2 dan 2 adalah satu-satunya bilangan prima yang bernilai genap.',
        options: [
          { key: 'TRUE', text: 'Benar' },
          { key: 'FALSE', text: 'Salah' }
        ],
        weight: 10,
        correctAnswer: 'TRUE',
        explanation: 'Benar, 2 adalah bilangan prima pertama dan satu-satunya bilangan prima genap.',
        status: 'ACTIVE',
        createdAt: new Date().toISOString()
      },
      {
        subjectId: subjectIdMap['MTK'],
        subjectName: 'Matematika',
        gradeLevel: 6,
        type: 'ESSAY',
        questionText: 'Pak Rudi memiliki sebidang kebun berbentuk persegi panjang dengan panjang 25 meter dan lebar 12 meter. Di sekeliling kebun akan dipasang tiang pagar dengan jarak antar tiang 2 meter. Hitunglah berapa banyak tiang pagar yang dibutuhkan Pak Rudi! Tuliskan langkah perhitungannya secara lengkap!',
        weight: 20,
        correctAnswer: '37 tiang. Keliling = 2 x (25 + 12) = 74 meter. Tiang = 74 : 2 = 37 tiang.',
        explanation: 'Kunci perhitungan: Keliling = 2 x (p + l) = 74 m. Jumlah tiang = 74 m / 2 m = 37 tiang.',
        status: 'ACTIVE',
        createdAt: new Date().toISOString()
      },
      {
        subjectId: subjectIdMap['IPAS'],
        subjectName: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)',
        gradeLevel: 6,
        type: 'MULTIPLE_CHOICE',
        questionText: 'Planet dalam tata surya yang dikenal dengan sebutan "Planet Merah" adalah ...',
        options: [
          { key: 'A', text: 'Merkurius' },
          { key: 'B', text: 'Venus' },
          { key: 'C', text: 'Mars' },
          { key: 'D', text: 'Jupiter' }
        ],
        weight: 15,
        correctAnswer: 'C',
        explanation: 'Planet Mars memiliki tanah yang banyak mengandung besi oksida yang membuatnya tampak kemerahan.',
        status: 'ACTIVE',
        createdAt: new Date().toISOString()
      },
      {
        subjectId: subjectIdMap['IPAS'],
        subjectName: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)',
        gradeLevel: 6,
        type: 'TRUE_FALSE',
        questionText: 'Fotosintesis pada tumbuhan memerlukan gas karbon dioksida dan menghasilkan oksigen serta glukosa.',
        options: [
          { key: 'TRUE', text: 'Benar' },
          { key: 'FALSE', text: 'Salah' }
        ],
        weight: 10,
        correctAnswer: 'TRUE',
        explanation: 'Reaksi fotosintesis: 6CO2 + 6H2O + cahaya -> C6H12O6 + 6O2.',
        status: 'ACTIVE',
        createdAt: new Date().toISOString()
      },
      {
        subjectId: subjectIdMap['IPAS'],
        subjectName: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)',
        gradeLevel: 6,
        type: 'ESSAY',
        questionText: 'Jelaskan mengapa energi terbarukan seperti pembangkit listrik tenaga surya (PLTS) dan kincir angin (PLTB) lebih ramah lingkungan dibandingkan bahan bakar fosil seperti batu bara dan minyak bumi!',
        weight: 15,
        correctAnswer: 'Karena tidak menghasilkan emisi gas rumah kaca, sumber daya tidak akan habis, dan mengurangi polusi udara.',
        explanation: 'Uraian dinilai berdasarkan poin: minim emisi karbon, berkelanjutan/tidak habis, dan ramah lingkungan.',
        status: 'ACTIVE',
        createdAt: new Date().toISOString()
      }
    ];

    const questionIds: string[] = [];
    for (const q of defaultQuestions) {
      const qRef = await addDoc(collection(db, 'questions'), q);
      questionIds.push(qRef.id);
    }

    // 5. Default Active Exam (Tryout / Ujian Harian Matematika & IPAS)
    const mtkQuestions = questionIds.slice(0, 4); // 4 questions with total weight 60
    const now = new Date();
    const startTime = new Date(now.getTime() - 10 * 60 * 1000).toISOString(); // started 10m ago
    const endTime = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(); // 7 days ahead

    await addDoc(collection(db, 'exams'), {
      title: 'Penilaian Harian Bersama (PHB) Matematika Semester Genap',
      code: 'PHB-MTK-06',
      description: 'Petunjuk: Berdoalah sebelum mengerjakan soal. Kerjakan soal yang mudah terlebih dahulu. Dilarang berbuat curang atau membuka catatan.',
      subjectId: subjectIdMap['MTK'],
      subjectName: 'Matematika',
      allowedClassIds: [classIdMap['Kelas 6-A'], classIdMap['Kelas 6-B']],
      questionIds: mtkQuestions,
      durationMinutes: 45,
      token: 'TR2025',
      isTokenActive: true,
      startTime,
      endTime,
      status: 'ONGOING',
      shuffleQuestions: false,
      shuffleOptions: false,
      publishResults: true,
      publishReview: false,
      maxAttempts: 1,
      kkm: 75,
      totalWeight: 60,
      createdAt: now.toISOString()
    });

    return {
      success: true,
      message: 'Data awal SDN Tanjungrejo 2 berhasil dipersiapkan: Kelas, Mapel, Siswa, Bank Soal, dan Ujian aktif dengan Token TR2025.'
    };
  } catch (error: any) {
    console.error('Error seeding data:', error);
    return { success: false, message: error.message || 'Gagal menyiapkan data awal' };
  }
}

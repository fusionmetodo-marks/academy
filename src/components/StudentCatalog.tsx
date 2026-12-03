import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, getDocs } from 'firebase/firestore';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth, db } from '../firebase';
import { subscribeUserEnrollments, addCourseToUser } from '../services/enrollmentService';
import { getCachedDocument, subscribeSharedCourses } from '../services/sharedFirestoreStore';
import { Play, SearchX, Plus, Check, BookmarkCheck, Sparkles, CheckCircle2, BookOpen, ChevronLeft, ChevronRight, Bell, BellRing, Clock } from 'lucide-react';
import ExpandableSearch from './ExpandableSearch';
import { Coupon, CoursePublicationStatus } from '../types';
import { EcosystemFooter } from './EcosystemFooter';
import { isMasterEmail } from '../utils/constants';
import { sortCoursesByLevel } from '../utils/courseSorting';
import { isCourseUpcoming, isCourseVisibleInShowcase, resolveCourseStatus } from '../utils/courseStatus';
import {
  cancelCourseLaunchNotification,
  reserveCourseLaunchNotification,
  subscribeCourseWaitlistReservation,
} from '../services/courseWaitlistService';
import CourseWaitlistAuthModal from './CourseWaitlistAuthModal';
import {
  subscribeChristmasBonusConfig,
  ChristmasBonusConfig,
  DEFAULT_CHRISTMAS_BONUS_CONFIG,
  isChristmasBonusCardActive,
} from '../services/christmasBonusService';
import ChristmasBonusCourseCard from './ChristmasBonusCourseCard';
import ChristmasBonusAuthModal from './ChristmasBonusAuthModal';

export interface Course {
  id: string;
  title: string;
  description: string;
  price: number;
  coverImage: string;
  isPublished: boolean;
  status?: CoursePublicationStatus;
  producerName?: string;
  instructor?: string;
  authorId?: string;
  authorEmail?: string;
  category?: 'course' | 'mentorship' | 'service';
  serviceType?: string;
}

export interface StudentCatalogProps {
  onSelectCourse: (course: Course) => void; 
}

export default function StudentCatalog({ onSelectCourse }: StudentCatalogProps) {
  const navigate = useNavigate();
  const [courses, setCourses] = useState<Course[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<any>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [enrolledCourseIds, setEnrolledCourseIds] = useState<string[]>([]);
  const [enrollingCourseId, setEnrollingCourseId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [christmasBonusConfig, setChristmasBonusConfig] = useState<ChristmasBonusConfig>(
    DEFAULT_CHRISTMAS_BONUS_CONFIG
  );
  const [showChristmasAuthModal, setShowChristmasAuthModal] = useState(false);
  const [waitlistStatusMap, setWaitlistStatusMap] = useState<Record<string, boolean>>({});
  const [reservingCourseId, setReservingCourseId] = useState<string | null>(null);
  const [waitlistModalCourse, setWaitlistModalCourse] = useState<Course | null>(null);

  useEffect(() => {
    const unsub = subscribeChristmasBonusConfig((cfg) => {
      setChristmasBonusConfig(cfg);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const fetchCoupons = async () => {
      try {
        const couponsData = await getCachedDocument<{ list?: Coupon[] }>('settings', 'coupons').catch(() => null);
        let loadedCoupons: Coupon[] = [];
        if (Array.isArray(couponsData?.list)) {
          loadedCoupons = couponsData.list;
        } else {
          const directCouponsSnap = await getDocs(collection(db, 'coupons')).catch(() => null);
          if (directCouponsSnap && !directCouponsSnap.empty) {
            loadedCoupons = directCouponsSnap.docs.map(d => ({ id: d.id, ...d.data() } as Coupon));
          }
        }
        const activeCoupons = loadedCoupons.filter(
          c => c && c.id !== 'cp_cfa75' && c.code !== 'CFA75' && c.active !== false
        );
        setCoupons(activeCoupons);
      } catch (err) {
        console.error("Erro ao carregar cupões no catálogo:", err);
      }
    };
    fetchCoupons();
  }, []);

  const getCourseDiscountInfo = (course: Course) => {
    if (!course.price || course.price === 0) return { isFree: true, hasDiscount: false, discountedPrice: 0, couponCode: null, discountValue: 0, discountType: 'percentage' };
    
    // Filtrar todos os cupões aplicáveis a este curso
    const applicableCoupons = coupons.filter(c => {
      if (c.active === false) return false; // Ignorar inativos

      if (c.scope === 'course') {
        return c.courseId === course.id;
      }
      if (c.scope === 'producer') {
        const courseAuthorId = course.authorId;
        const courseAuthorEmail = course.authorEmail;
        const couponProducerId = c.producerId;
        const couponProducerEmail = c.producerEmail;
        
        if (couponProducerId && courseAuthorId && couponProducerId === courseAuthorId) return true;
        if (couponProducerEmail && courseAuthorEmail && couponProducerEmail.toLowerCase() === courseAuthorEmail.toLowerCase()) return true;
        
        // Cursos antigos sem owner são do admin
        const isCourseOldAdmin = !courseAuthorId && !courseAuthorEmail;
        // Cupões criados pelo admin (ou antes de ter email salvo)
        const isCouponAdmin = !couponProducerEmail || isMasterEmail(couponProducerEmail);
        
        if (isCourseOldAdmin && isCouponAdmin) {
           return true;
        }
        
        return false;
      }
      if (c.scope === 'all' || c.scope === 'general' || !c.scope) {
        return !c.courseId; // Cupão geral não pode estar atrelado a um ID de curso específico
      }
      return false;
    });

    if (applicableCoupons.length === 0) {
      return { isFree: false, hasDiscount: false, discountedPrice: course.price, couponCode: null, discountValue: 0, discountType: 'percentage' };
    }

    // Encontrar o cupão que oferece o MAIOR desconto
    let bestCoupon = null;
    let maxDiscountAmount = 0;

    applicableCoupons.forEach(coupon => {
      let currentDiscountAmount = 0;
      if (coupon.type === 'percentage') {
        currentDiscountAmount = (course.price * Number(coupon.discountValue)) / 100;
      } else if (coupon.type === 'fixed') {
        currentDiscountAmount = Number(coupon.discountValue);
      }
      
      if (currentDiscountAmount > course.price) {
        currentDiscountAmount = course.price;
      }

      if (currentDiscountAmount > maxDiscountAmount) {
        maxDiscountAmount = currentDiscountAmount;
        bestCoupon = coupon;
      }
    });

    if (!bestCoupon || maxDiscountAmount <= 0) {
      return { isFree: false, hasDiscount: false, discountedPrice: course.price, couponCode: null, discountValue: 0, discountType: 'percentage' };
    }
    
    const discountedPrice = Math.max(0, course.price - maxDiscountAmount);
    return {
      isFree: false,
      hasDiscount: discountedPrice < course.price,
      discountedPrice,
      couponCode: bestCoupon.code,
      discountValue: bestCoupon.discountValue,
      discountType: bestCoupon.type
    };
  };



  useEffect(() => {
    let unsubEnroll = () => {};

    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      unsubEnroll();

      if (user) {
        const isMaster = isMasterEmail(user.email);

        // Escuta perfil e matrículas do aluno em tempo real diretamente do documento de usuário
        unsubEnroll = subscribeUserEnrollments(user, (enrollData) => {
          const profile = enrollData.userProfile || {};
          const isUserAdmin = isMaster || profile.role === 'admin';
          setIsAdmin(isUserAdmin);
          setUserProfile(profile);

          const list = Array.isArray(enrollData.enrolledCourses) ? [...enrollData.enrolledCourses] : [];
          // Sincronização direta e reativa: reflete fielmente adições e remoções imediatas do admin
          setEnrolledCourseIds(list);
        });
      } else {
        setIsAdmin(false);
        setUserProfile(null);
        setEnrolledCourseIds([]);
      }
    });

    return () => {
      unsubAuth();
      unsubEnroll();
    };
  }, []);

  const checkUserHasAccess = (course: Course) => {
    if (!currentUser) return false;
    // Apenas quem possui matrícula explicitamente associada na conta
    return enrolledCourseIds.includes(course.id);
  };

  useEffect(() => {
    const unsub = subscribeSharedCourses((allCourses) => {
      const coursesList = allCourses
        .filter((c) => isCourseVisibleInShowcase(c))
        .map((c) => ({ ...c, status: resolveCourseStatus(c) })) as Course[];
      setCourses(sortCoursesByLevel(coursesList));
      setIsLoading(false);
    }, (error) => {
      console.error("Erro ao buscar cursos:", error);
      setIsLoading(false);
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    if (!currentUser?.uid) {
      setWaitlistStatusMap({});
      return;
    }
    const upcoming = courses.filter((c) => isCourseUpcoming(c));
    if (upcoming.length === 0) {
      setWaitlistStatusMap({});
      return;
    }
    const unsubs = upcoming.map((c) =>
      subscribeCourseWaitlistReservation(c.id, currentUser.uid, (reserved) => {
        setWaitlistStatusMap((prev) => ({ ...prev, [c.id]: reserved }));
      })
    );
    return () => unsubs.forEach((u) => u());
  }, [courses, currentUser?.uid]);

  useEffect(() => {
    if (courses.length === 0) return;
    const timer = setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % courses.length);
    }, 6000);
    return () => clearInterval(timer);
  }, [courses.length]);

  const handleToggleWaitlist = async (e: React.MouseEvent, course: Course) => {
    e.stopPropagation();
    if (!currentUser) {
      setWaitlistModalCourse(course);
      return;
    }
    if (reservingCourseId) return;

    const alreadyReserved = Boolean(waitlistStatusMap[course.id]);
    try {
      setReservingCourseId(course.id);
      if (alreadyReserved) {
        await cancelCourseLaunchNotification(course.id, currentUser.uid);
        setToastMessage(`Aviso de lançamento cancelado para "${course.title}".`);
      } else {
        await reserveCourseLaunchNotification({
          courseId: course.id,
          courseTitle: course.title,
          user: currentUser,
        });
        setToastMessage(`Notificação ativa! Avisaremos assim que "${course.title}" lançar.`);
      }
      setTimeout(() => setToastMessage(null), 4000);
    } catch (err) {
      console.error('Erro ao alternar reserva de lançamento:', err);
    } finally {
      setReservingCourseId(null);
    }
  };

  const handleQuickAddFreeCourse = async (e: React.MouseEvent, course: Course) => {
    e.stopPropagation();
    if (isCourseUpcoming(course)) {
      await handleToggleWaitlist(e, course);
      return;
    }
    if (enrollingCourseId) return;
    const currentUser = auth.currentUser;
    if (!currentUser) {
      onSelectCourse(course);
      return;
    }

    try {
      setEnrollingCourseId(course.id);
      await addCourseToUser(currentUser.uid, currentUser.email, course.id);
      setToastMessage(`" ${course.title} " foi adicionado aos Meus Cursos!`);
      setTimeout(() => setToastMessage(null), 4000);
    } catch (err) {
      console.error("Erro ao adicionar curso grátis:", err);
    } finally {
      setEnrollingCourseId(null);
    }
  };

  const isBonusCardActive = isChristmasBonusCardActive(christmasBonusConfig);
  const qSearch = searchTerm.trim().toLowerCase();
  const matchesBonusSearch =
    isBonusCardActive &&
    (!qSearch ||
      (christmasBonusConfig.title || '').toLowerCase().includes(qSearch) ||
      (christmasBonusConfig.subtitle || '').toLowerCase().includes(qSearch) ||
      (christmasBonusConfig.description || '').toLowerCase().includes(qSearch) ||
      'natal'.includes(qSearch) ||
      'marks'.includes(qSearch) ||
      'ao vivo'.includes(qSearch));

  const handleChristmasBonusClick = () => {
    if (currentUser) {
      navigate('/library/bonus-natal');
      return;
    }
    setShowChristmasAuthModal(true);
  };

  if (isLoading) {
    return <div className="flex justify-center items-center h-screen bg-[#0a0a0a] text-[#e9c349]">Carregando catálogo...</div>;
  }

  if (courses.length === 0 && !isBonusCardActive) {
    return <div className="flex justify-center items-center h-screen bg-[#0a0a0a] text-gray-500">Nenhum curso disponível no momento.</div>;
  }

  const currentCourse = courses.length > 0 ? courses[currentIndex % courses.length] : null;

  const filteredCourses = courses.filter(course => 
    course.title.toLowerCase().includes(searchTerm.toLowerCase()) || 
    course.description.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="bg-[#0a0a0a] min-h-screen text-white pb-16 sm:pb-20 relative">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-4 z-50 bg-emerald-500 text-black font-extrabold px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-2 text-xs sm:text-sm animate-in slide-in-from-top duration-300 border border-emerald-300">
          <Check className="w-5 h-5 stroke-[3]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* BANNER DESTAQUE (HERO) - Cobre todas as extremidades e cantos */}
      {currentCourse && (
      <div className="relative w-full h-[320px] xs:h-[360px] sm:h-[440px] md:h-[500px] lg:h-[560px] xl:h-[620px] overflow-hidden bg-black">
        {/* Imagem de Capa cobrindo 100% das extremidades com alta nitidez */}
        <div className="absolute inset-0 w-full h-full">
          {currentCourse.coverImage ? (
            <img 
              src={currentCourse.coverImage} 
              alt={currentCourse.title} 
              className="w-full h-full object-cover object-center transition-all duration-700" 
            />
          ) : (
            <div className="w-full h-full bg-[#121212] flex items-center justify-center text-gray-500 font-mono text-sm">
              Money Building - Academia de Opções Binárias
            </div>
          )}
          {/* Vinheta suave focada na base e lateral esquerda para legibilidade sem tapar a arte do banner */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent"></div>
          <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/20 to-transparent"></div>
        </div>

        {/* Informações agrupadas no cantozinho inferior esquerdo de forma suave sem caixa ou borda */}
        <div className="absolute bottom-3 left-3 sm:bottom-6 sm:left-6 md:bottom-8 md:left-8 z-20 max-w-sm sm:max-w-md md:max-w-lg lg:max-w-xl pointer-events-auto">
          <span className={`text-[9px] sm:text-[10px] font-black px-2 py-0.5 rounded-full w-max mb-1.5 uppercase tracking-wider border inline-flex items-center gap-1 drop-shadow ${
            isCourseUpcoming(currentCourse)
              ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
              : 'bg-[#e9c349]/20 text-[#e9c349] border-[#e9c349]/30'
          }`}>
            {isCourseUpcoming(currentCourse) ? '⏳ Próximo Lançamento' : '🌟 Em Destaque'}
          </span>
          <h1 className="text-base sm:text-lg md:text-xl lg:text-2xl font-black text-white mb-1 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)] leading-tight line-clamp-2">
            {currentCourse.title}
          </h1>
          <p className="text-gray-200 text-[11px] sm:text-xs leading-relaxed line-clamp-2 mb-3 opacity-95 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
            {currentCourse.description}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {checkUserHasAccess(currentCourse) ? (
              <>
                <button 
                  onClick={() => navigate(`/classroom?courseId=${currentCourse.id}`)}
                  className="bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold px-3.5 py-2 sm:px-4 sm:py-2.5 text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-lg active:scale-95"
                >
                  <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-black" /> 
                  <span>Assistir Aulas</span>
                </button>
                <span className="text-[11px] sm:text-xs font-bold px-3 py-2 bg-black/50 backdrop-blur-sm text-emerald-400 rounded-xl flex items-center gap-1.5 drop-shadow">
                  <Check className="w-3.5 h-3.5 stroke-[3]" /> Na sua conta
                </span>
              </>
            ) : isCourseUpcoming(currentCourse) ? (
              <>
                <button
                  type="button"
                  onClick={(e) => handleToggleWaitlist(e, currentCourse)}
                  disabled={reservingCourseId === currentCourse.id}
                  className={`font-extrabold px-3.5 py-2 sm:px-4 sm:py-2.5 text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-lg active:scale-95 border ${
                    waitlistStatusMap[currentCourse.id]
                      ? 'bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-200 border-emerald-400/50'
                      : 'bg-amber-400 hover:bg-amber-300 text-black border-amber-300'
                  }`}
                >
                  {waitlistStatusMap[currentCourse.id] ? (
                    <BellRing className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  ) : (
                    <Bell className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  )}
                  <span>
                    {waitlistStatusMap[currentCourse.id] ? 'Notificação Ativa ✓' : 'Avise-me'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectCourse(currentCourse)}
                  className="bg-black/65 hover:bg-black/80 text-white border border-white/20 font-bold px-3.5 py-2 sm:px-4 sm:py-2.5 text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer backdrop-blur-sm"
                >
                  <BookOpen className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#e9c349]" />
                  <span>Ver Detalhes</span>
                </button>
                {(() => {
                  const discountInfo = getCourseDiscountInfo(currentCourse);
                  return (
                    <span className="text-xs sm:text-sm font-extrabold px-3 py-2 bg-black/50 backdrop-blur-sm rounded-xl text-[#e9c349] drop-shadow">
                      {discountInfo.isFree
                        ? 'GRÁTIS'
                        : new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(
                            discountInfo.hasDiscount ? discountInfo.discountedPrice : currentCourse.price
                          )}
                    </span>
                  );
                })()}
              </>
            ) : (
              <>
                <button 
                  onClick={() => onSelectCourse(currentCourse)}
                  className="bg-[#e9c349] hover:bg-[#d4b03f] text-black font-extrabold px-3.5 py-2 sm:px-4 sm:py-2.5 text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-lg active:scale-95"
                >
                  <BookOpen className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> 
                  <span>Ver Detalhes</span>
                </button>
                {(() => {
                  const discountInfo = getCourseDiscountInfo(currentCourse);
                  if (discountInfo.isFree) {
                    return (
                      <span className="text-xs sm:text-sm font-extrabold px-3 py-2 bg-black/50 backdrop-blur-sm rounded-xl text-emerald-400 drop-shadow">
                        GRÁTIS
                      </span>
                    );
                  }
                  if (discountInfo.hasDiscount) {
                    return (
                      <span className="text-xs sm:text-sm font-extrabold px-3 py-2 bg-black/50 backdrop-blur-sm rounded-xl flex items-center gap-2 drop-shadow">
                        <span className="text-[#e9c349]">
                          {new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(discountInfo.discountedPrice)}
                        </span>
                        <span className="text-[10px] line-through text-stone-300 font-bold font-mono">
                          {new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(currentCourse.price)}
                        </span>
                      </span>
                    );
                  }
                  return (
                    <span className="text-xs sm:text-sm font-extrabold px-3 py-2 bg-black/50 backdrop-blur-sm rounded-xl text-[#e9c349] drop-shadow">
                      {new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(currentCourse.price)}
                    </span>
                  );
                })()}
              </>
            )}
          </div>
        </div>

        {/* Controles discretos do banner no canto inferior direito */}
        {courses.length > 1 && (
          <div className="absolute bottom-3 right-3 sm:bottom-6 sm:right-6 z-20 flex items-center gap-1 bg-black/60 backdrop-blur-md px-2 py-1.5 rounded-full border border-white/10 shadow-lg">
            <button 
              onClick={() => setCurrentIndex((prev) => (prev - 1 + courses.length) % courses.length)}
              className="p-1 rounded-full hover:bg-white/20 text-white transition-all cursor-pointer"
              title="Anterior"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10px] font-mono font-bold text-gray-300 px-1">
              {currentIndex + 1}/{courses.length}
            </span>
            <button 
              onClick={() => setCurrentIndex((prev) => (prev + 1) % courses.length)}
              className="p-1 rounded-full hover:bg-white/20 text-white transition-all cursor-pointer"
              title="Próximo"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
      )}

      {/* VITRINE EM GRID - Preenche todas as laterais com fluidez */}
      <div className="w-full px-3.5 sm:px-6 lg:px-8 xl:px-10 mt-6 sm:mt-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 sm:mb-8">
          <h2 className="text-lg sm:text-xl md:text-2xl font-bold tracking-tight font-headline">Catálogo de Cursos</h2>
          <ExpandableSearch 
            value={searchTerm} 
            onChange={setSearchTerm} 
            placeholder="Pesquisar por título ou descrição..."
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4 sm:gap-6">
          {matchesBonusSearch && (
            <ChristmasBonusCourseCard
              config={christmasBonusConfig}
              isAuthenticated={Boolean(currentUser)}
              variant="catalog"
              onOpen={handleChristmasBonusClick}
            />
          )}
          {filteredCourses.length > 0 || matchesBonusSearch ? (
            filteredCourses.map((course) => {
              const hasAccess = checkUserHasAccess(course);
              const isFree = !course.price || course.price === 0;
              const isUpcoming = isCourseUpcoming(course);
              const isReserved = Boolean(waitlistStatusMap[course.id]);

              return (
                <div 
                  key={course.id} 
                  onClick={() => {
                    if (hasAccess) {
                      navigate(`/classroom?courseId=${course.id}`);
                    } else {
                      onSelectCourse(course);
                    }
                  }} 
                  className={`bg-[#131313] border rounded-xl sm:rounded-2xl overflow-hidden transition-all cursor-pointer flex flex-col shadow-lg active:scale-[0.99] group ${
                    isUpcoming
                      ? 'border-amber-400/30 hover:border-amber-400/60'
                      : 'border-gray-800/80 hover:border-[#e9c349]/50'
                  }`}
                >
                  <div className="h-36 sm:h-48 md:h-52 overflow-hidden relative">
                    {course.coverImage ? (
                      <img src={course.coverImage} alt={course.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                    ) : (
                      <div className="w-full h-full bg-gray-800 flex items-center justify-center text-gray-500 text-xs">Sem Capa</div>
                    )}
                    {hasAccess ? (
                      <div className="absolute top-2.5 right-2.5 bg-emerald-500 text-black px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full text-[10px] sm:text-xs font-black font-mono shadow-md flex items-center gap-1 backdrop-blur-md">
                        <Check className="w-3.5 h-3.5 stroke-[3]" /> Na sua conta
                      </div>
                    ) : isUpcoming ? (
                      <div className="absolute top-2.5 right-2.5 bg-black/80 text-amber-300 border border-amber-400/45 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full text-[10px] sm:text-xs font-black font-mono shadow-md flex items-center gap-1 backdrop-blur-md">
                        <Clock className="w-3 h-3" /> Brevemente
                      </div>
                    ) : isFree ? (
                      <div className="absolute top-2.5 right-2.5 bg-emerald-500/80 text-black px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full text-[10px] sm:text-xs font-extrabold font-mono shadow-md backdrop-blur-md">
                        Grátis
                      </div>
                    ) : null}
                  </div>
                  <div className="p-3.5 sm:p-5 md:p-6 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2 text-[10px] sm:text-xs text-gray-400 font-semibold mb-1">
                        <span>
                          Por: <span className="text-[#e9c349] font-bold">{course.producerName || course.instructor || 'Marks o Monstro'}</span>
                        </span>
                        {course.category === 'service' && (
                          <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shrink-0">
                            {course.serviceType ? course.serviceType.toUpperCase() : 'SERVIÇO'}
                          </span>
                        )}
                        {course.category === 'mentorship' && (
                          <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-purple-500/15 text-purple-400 border border-purple-500/30 shrink-0">
                            MENTORIA VIP
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm sm:text-base md:text-lg font-bold text-white mb-1.5 sm:mb-2 line-clamp-2">{course.title}</h3>
                      <p className="text-gray-400 text-[11px] sm:text-xs md:text-sm line-clamp-4 leading-relaxed mb-3 sm:mb-5">{course.description}</p>
                    </div>

                    <div className="flex items-center justify-between pt-3 border-t border-gray-800/60 mt-auto">
                      {hasAccess ? (
                        <>
                          <div className="flex items-center gap-1.5 text-emerald-400 font-extrabold text-xs sm:text-sm">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                            <span>Acesso Liberado</span>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate(`/classroom?courseId=${course.id}`);
                            }}
                            className="bg-emerald-500 hover:bg-emerald-400 text-black px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-black flex items-center gap-1.5 shadow-md transition-all active:scale-95 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-black" />
                            <span>Assistir Aulas</span>
                          </button>
                        </>
                      ) : (
                        <>
                          {(() => {
                            const discountInfo = getCourseDiscountInfo(course);
                            if (discountInfo.isFree) {
                              return <span className="font-extrabold text-sm sm:text-base md:text-lg text-emerald-400">GRÁTIS</span>;
                            }
                            if (discountInfo.hasDiscount) {
                              return (
                                <div className="flex flex-col items-start leading-none py-1">
                                  <div className="flex items-center gap-1.5 mb-1">
                                    <span className="text-[10px] sm:text-xs text-stone-500 line-through font-bold font-mono">
                                      {new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(course.price)}
                                    </span>
                                    <span className="text-[9px] font-extrabold text-[#e9c349] bg-[#e9c349]/10 border border-[#e9c349]/20 px-1 py-0.2 rounded-md font-mono scale-90 origin-left">
                                      -{discountInfo.discountType === 'percentage' ? `${discountInfo.discountValue}%` : 'Desconto'}
                                    </span>
                                  </div>
                                  <span className="font-black text-sm sm:text-base md:text-lg text-[#e9c349] tracking-tight">
                                    {new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(discountInfo.discountedPrice)}
                                  </span>
                                </div>
                              );
                            }
                            return (
                              <span className="font-bold text-sm sm:text-base md:text-lg text-[#e9c349]">
                                {new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(course.price)}
                              </span>
                            );
                          })()}

                          {isUpcoming ? (
                            <button
                              type="button"
                              id={`btn-catalog-waitlist-${course.id}`}
                              onClick={(e) => handleToggleWaitlist(e, course)}
                              disabled={reservingCourseId === course.id}
                              className={`px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border disabled:opacity-60 ${
                                isReserved
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25'
                                  : 'bg-amber-400/15 text-amber-300 border-amber-400/45 hover:bg-amber-400/25'
                              }`}
                            >
                              {isReserved ? (
                                <BellRing className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Bell className="w-3.5 h-3.5 text-amber-300" />
                              )}
                              <span>{isReserved ? 'Notificação Ativa ✓' : 'Avise-me'}</span>
                            </button>
                          ) : isFree ? (
                            <span className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold hover:bg-emerald-500/20 transition-all flex items-center gap-1">
                              <BookOpen className="w-3.5 h-3.5" />
                              Matricular Grátis
                            </span>
                          ) : (
                            <span className="bg-[#e9c349] text-black px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold hover:bg-[#d4b03f] transition-all">
                              {course.category === 'mentorship' ? 'Ver Detalhes / Comprar Mentoria' : course.category === 'service' ? 'Ver Detalhes / Contratar Serviço' : 'Ver Detalhes / Comprar'}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="col-span-full flex flex-col items-center justify-center py-20 text-gray-500">
              <SearchX className="w-12 h-12 mb-4 opacity-50" />
              <p>Nenhum curso encontrado com esse termo.</p>
            </div>
          )}
        </div>
      </div>

      <div className="mt-12 border-t border-gray-800/60">
        <EcosystemFooter />
      </div>

      <ChristmasBonusAuthModal
        isOpen={showChristmasAuthModal}
        onClose={() => setShowChristmasAuthModal(false)}
        title={christmasBonusConfig.title || 'Bônus de Natal'}
      />

      <CourseWaitlistAuthModal
        isOpen={Boolean(waitlistModalCourse)}
        onClose={() => setWaitlistModalCourse(null)}
        courseId={waitlistModalCourse?.id || ''}
        courseTitle={waitlistModalCourse?.title || ''}
        coursePrice={waitlistModalCourse?.price}
        category={waitlistModalCourse?.category}
      />
    </div>
  );
}

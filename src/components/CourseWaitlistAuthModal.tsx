import React from 'react';
import { Bell, LogIn, UserPlus, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { slugify } from '../utils/slugify';

interface CourseWaitlistAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  courseId: string;
  courseTitle: string;
  coursePrice?: number;
  category?: 'course' | 'mentorship' | 'service' | string;
}

export default function CourseWaitlistAuthModal({
  isOpen,
  onClose,
  courseId,
  courseTitle,
  coursePrice,
  category,
}: CourseWaitlistAuthModalProps) {
  const navigate = useNavigate();

  if (!isOpen) return null;

  const isMentorship = category === 'mentorship';
  const isService = category === 'service';
  const itemLabel = isMentorship ? 'a mentoria' : isService ? 'o serviço' : 'o curso';
  const courseSlug = slugify(courseTitle || courseId);

  const handleGoToAuth = (path: '/criar-conta' | '/entrar') => {
    try {
      sessionStorage.setItem('post_register_course_id', courseId);
      sessionStorage.setItem('post_register_action', 'waitlist');
      sessionStorage.setItem('post_register_slug', courseSlug);
    } catch {
      // ignore storage failure
    }
    onClose();
    navigate(path);
  };

  const formattedPrice =
    !coursePrice || coursePrice === 0
      ? 'GRÁTIS'
      : new Intl.NumberFormat('pt-AO', {
          style: 'currency',
          currency: 'AOA',
          maximumFractionDigits: 0,
        }).format(coursePrice);

  return (
    <div className="fixed inset-0 z-[999] flex items-center justify-center p-4">
      <div
        onClick={onClose}
        className="absolute inset-0 bg-black/85 backdrop-blur-sm"
      />

      <div className="relative bg-[#141414] border border-amber-400/35 rounded-2xl p-6 sm:p-8 max-w-md w-full shadow-2xl text-center space-y-5 z-10 animate-in fade-in zoom-in-95 duration-200">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 text-stone-400 hover:text-white p-1.5 rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
          title="Fechar"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="w-14 h-14 rounded-2xl bg-amber-400/15 text-amber-300 flex items-center justify-center mx-auto border border-amber-400/35 shadow-lg">
          <Bell className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-amber-400/15 text-amber-300 border border-amber-400/30 font-mono">
            Próximo Lançamento · Reserva Gratuita
          </span>
          <h3 className="font-headline font-black text-xl text-white">
            Avise-me Quando Lançar
          </h3>
          <p className="text-stone-300 text-xs sm:text-sm leading-relaxed">
            Para reservar o aviso prioritário d{itemLabel.slice(1)}{' '}
            <strong className="text-white">"{courseTitle}"</strong> (valor previsto:{' '}
            <strong className="text-[#e9c349]">{formattedPrice}</strong>), entre na sua conta ou crie uma conta grátis.
          </p>
          <p className="text-stone-400 text-[11px] leading-relaxed">
            Assim que a primeira aula for publicada, a plataforma vai avisar você na hora para concluir o pagamento e garantir acesso.
          </p>
        </div>

        <div className="space-y-3 pt-1">
          <button
            type="button"
            id="btn-waitlist-modal-register"
            onClick={() => handleGoToAuth('/criar-conta')}
            className="w-full py-3.5 bg-[#e9c349] hover:bg-[#d4b03f] text-stone-950 rounded-xl font-extrabold text-sm flex items-center justify-center gap-2 transition-all shadow-lg shadow-[#e9c349]/15 cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>Criar Conta Grátis</span>
          </button>

          <button
            type="button"
            id="btn-waitlist-modal-login"
            onClick={() => handleGoToAuth('/entrar')}
            className="w-full py-3.5 bg-white/5 hover:bg-white/10 text-white border border-white/15 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <LogIn className="w-4 h-4 text-[#e9c349]" />
            <span>Já Tenho Conta · Entrar</span>
          </button>
        </div>

        <p className="text-[10px] text-stone-500 font-medium">
          A reserva de aviso não tem qualquer custo e leva menos de 1 minuto.
        </p>
      </div>
    </div>
  );
}

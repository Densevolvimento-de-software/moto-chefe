// Área de toque de 44 px no celular, qualquer que seja a altura do botão (padrão 32 px, sm 28 px): o pseudo-elemento
// fica centrado no botão, 22 px para cima e 22 px para baixo do meio. Altura do pseudo = H - 2 x (H/2 - 22) = 44 px.
export const AREA_DE_TOQUE_NO_CELULAR = "max-md:relative max-md:before:absolute max-md:before:top-[calc(50%-22px)] max-md:before:bottom-[calc(50%-22px)] max-md:before:left-0 max-md:before:right-0 max-md:before:content-['']"

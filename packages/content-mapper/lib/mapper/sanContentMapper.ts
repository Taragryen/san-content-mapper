import { createContentMapper } from './contentMapper.js';

export const sanContentMapper = createContentMapper();
export const { openProject, closeProject, transform: transformSan } = sanContentMapper;

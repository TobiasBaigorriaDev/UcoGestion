import { type INestApplication, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { ModulesContainer } from '@nestjs/core';

import { PUBLIC_ROUTE_METADATA } from '../../src/modules/auth/public-route.decorator.js';

export interface DiscoveredRoute { readonly method: string; readonly path: string; readonly isPublic: boolean }

/** Every HTTP route the running application registers, read from Nest metadata. */
export function discoverRoutes(app: INestApplication): DiscoveredRoute[] {
  const routes: DiscoveredRoute[] = [];
  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as (new (...args: never[]) => unknown) | null;
      if (!controller) continue;
      const prefixes = [Reflect.getMetadata(PATH_METADATA, controller) as string | string[] | undefined].flat();
      const classPublic = Reflect.getMetadata(PUBLIC_ROUTE_METADATA, controller) === true;
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as Record<string, unknown>)[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const paths = Reflect.getMetadata(PATH_METADATA, handler) as string | string[] | undefined;
        if (paths === undefined) continue;
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
        const isPublic = classPublic || Reflect.getMetadata(PUBLIC_ROUTE_METADATA, handler) === true;
        for (const prefix of prefixes) {
          for (const path of [paths].flat()) {
            const joined = ['/api/v1', prefix ?? '', path].map(part => part.replace(/^\/+|\/+$/g, ''))
              .filter(Boolean).join('/');
            routes.push({ method, path: `/${joined}`, isPublic });
          }
        }
      }
    }
  }
  return routes;
}
